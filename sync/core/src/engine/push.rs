//! Outgoing changes (Д18): bodies first, then commits. The pass looks at the disk again after the
//! incoming changes were applied, so that what it sends is what is on disk now.

use std::collections::{BTreeMap, BTreeSet};

use amby_sync_proto::error_code as code;
use amby_sync_proto::PART_SIZE;

use crate::crypto::body::seal_body;
use crate::crypto::header::{canonical_header_json, seal_header, Header, ItemKind};
use crate::crypto::keys::{BodyId, ItemId};
use crate::crypto::padme::sealed_body_len;

use super::classify::{applied_hints, classify, Lc};
use super::flow::{Flow, Res};
use super::model::{
    CycleReport, ItemRecord, PassLimits, PendingCommit, PendingUpload, RenameHint, StateOp,
    SyncState, UnsyncedReason, UnsyncedRecord,
};
use super::plan::Undelete;
use super::ports::{CommitItem, CommitReply, FsError, LimitSource, RemoteError, ServerInfo};
use super::scan::{scan, Scan};
use super::sync::Engine;
use super::util::{base_eligible, hash_of, is_unmaterialised, FixedRandom};

/// One change on its way to the server.
#[derive(Clone)]
struct Out {
    item: ItemId,
    base_version: u64,
    header: Header,
    blob: Option<BodyId>,
    after: ItemRecord,
}

impl Engine {
    /// Adds the hints the application recorded while the pass ran (Д70); call it right after a
    /// scan, before the classification.
    pub(super) fn absorb_late_hints(&mut self, hints: &mut Vec<RenameHint>) {
        for hint in self.ports.fs.take_rename_hints() {
            if !hints.contains(&hint) {
                hints.push(hint);
            }
        }
    }

    /// Sends what differs from the bases. Returns the disk as it was seen, for the list of files
    /// that are not synchronised.
    pub(super) fn push(
        &mut self,
        info: &ServerInfo,
        undelete: &BTreeMap<String, Undelete>,
        hints: &mut Vec<RenameHint>,
        report: &mut CycleReport,
        reuse: Option<&Scan>,
    ) -> Res<Option<Scan>> {
        if self.ports.fs.recovery_pending()? {
            // Д59: a multi-file operation is unfinished; nothing leaves this device.
            report.outgoing_paused = true;
            return Ok(None);
        }
        let mut state = self.ports.state.load()?;
        // Audit 11.1: when the apply step changed nothing, the listing of the first walk still
        // describes the disk and is used again. A hint that arrived since then means the user
        // moved something: the vault is listed again. The upload reads and hashes the bytes
        // itself, so a file edited after the listing is never sent with a stale hash.
        let known_hints = hints.len();
        let reused = match reuse {
            Some(first) => {
                self.absorb_late_hints(hints);
                (hints.len() == known_hints).then_some(first)
            }
            None => None,
        };
        let listed;
        let disk: &Scan = match reused {
            Some(first) => first,
            None => {
                listed = scan(
                    &mut *self.ports.fs,
                    &state.items,
                    self.config.max_file_bytes,
                    (report.limits.max_file_bytes, report.limits.max_file_source),
                )?;
                self.absorb_late_hints(hints);
                &listed
            }
        };
        let classes = classify(&state.items, disk, hints);
        self.ports
            .fs
            .rename_hints_applied(&applied_hints(&state.items, &classes, hints));

        // Files that were written by us or only touched: remember size and time, so that the next
        // pass does not read them again (Д12).
        let mut refresh = Vec::new();
        for record in state.items.values() {
            if record.deleted || record.kind != ItemKind::File || is_unmaterialised(record) {
                continue;
            }
            if classes.get(record.item_id.as_bytes()) == Some(&Lc::Same) {
                if let Some(file) = disk.files.get(&record.path) {
                    if file.size != record.size || file.mtime_ns != record.mtime_ns {
                        let mut updated = record.clone();
                        updated.size = file.size;
                        updated.mtime_ns = file.mtime_ns;
                        refresh.push(StateOp::PutItem(updated));
                    }
                }
            }
        }
        if !refresh.is_empty() {
            self.ports.state.apply(&refresh)?;
            state = self.ports.state.load()?;
        }

        let mut outs: Vec<Out> = Vec::new();
        let mut skipped: Vec<UnsyncedRecord> = Vec::new();
        let mut uploads = state.uploads.clone();
        let mut moved_to: BTreeSet<String> = BTreeSet::new();

        let records: Vec<ItemRecord> = state.items.values().cloned().collect();
        for record in &records {
            if record.deleted || record.newer_format || is_unmaterialised(record) {
                continue;
            }
            let Some(class) = classes.get(record.item_id.as_bytes()) else {
                continue;
            };
            match (record.kind, class) {
                (_, Lc::Same | Lc::Blocked) => {}
                (ItemKind::File, Lc::Edited) => {
                    let Some(file) = disk.files.get(&record.path) else {
                        continue;
                    };
                    let (disk_path, mtime) = (file.disk.clone(), file.mtime_ns);
                    let path = record.path.clone();
                    if let Some(out) = self.file_out(
                        record,
                        &path,
                        &disk_path,
                        mtime,
                        true,
                        &mut uploads,
                        &mut skipped,
                        report,
                        None,
                    )? {
                        outs.push(out);
                    }
                }
                (ItemKind::File, Lc::Moved { to, edited }) => {
                    moved_to.insert(to.clone());
                    let Some(file) = disk.files.get(to) else {
                        continue;
                    };
                    let (disk_path, mtime) = (file.disk.clone(), file.mtime_ns);
                    if let Some(out) = self.file_out(
                        record,
                        to,
                        &disk_path,
                        mtime,
                        *edited,
                        &mut uploads,
                        &mut skipped,
                        report,
                        None,
                    )? {
                        outs.push(out);
                    }
                }
                (ItemKind::File, Lc::Deleted) => {
                    let header = Header {
                        format: 1,
                        version: record.version + 1,
                        kind: ItemKind::File,
                        path: record.path.clone(),
                        size: 0,
                        mtime_ms: 0,
                        content_hash: None,
                        body_id: None,
                        deleted: true,
                        extra: record.extra.clone(),
                    };
                    let mut after = record.clone();
                    after.version += 1;
                    after.deleted = true;
                    after.content_hash = None;
                    after.size = 0;
                    after.body_id = None;
                    after.mtime_ns = 0;
                    outs.push(Out {
                        item: record.item_id,
                        base_version: record.version,
                        header,
                        blob: None,
                        after,
                    });
                }
                (ItemKind::Folder, Lc::Deleted) => {
                    let header =
                        folder_header(record, record.path.clone(), record.version + 1, true);
                    let mut after = record.clone();
                    after.version += 1;
                    after.deleted = true;
                    outs.push(Out {
                        item: record.item_id,
                        base_version: record.version,
                        header,
                        blob: None,
                        after,
                    });
                }
                (ItemKind::Folder, Lc::Moved { to, .. }) => {
                    moved_to.insert(to.clone());
                    let header = folder_header(record, to.clone(), record.version + 1, false);
                    let mut after = record.clone();
                    after.version += 1;
                    after.path = to.clone();
                    outs.push(Out {
                        item: record.item_id,
                        base_version: record.version,
                        header,
                        blob: None,
                        after,
                    });
                }
                _ => {}
            }
        }

        // New files and new empty folders (Д45).
        let file_record_paths: BTreeSet<&str> = records
            .iter()
            .filter(|r| !r.deleted && r.kind == ItemKind::File && !is_unmaterialised(r))
            .map(|r| r.path.as_str())
            .collect();
        let folder_record_paths: BTreeSet<&str> = records
            .iter()
            .filter(|r| !r.deleted && r.kind == ItemKind::Folder && !is_unmaterialised(r))
            .map(|r| r.path.as_str())
            .collect();
        let mut taken_items: BTreeSet<[u8; 16]> = BTreeSet::new();
        // A server item whose name this system cannot hold has no file here under that name; a
        // local file of exactly its content, found by the full reconcile after a `resync` or a
        // lost state, is that item, not a new file (Э4, from Э3): uploading it under its old
        // path would put a duplicate on the server. Each such item stands for one local file.
        let mut unplaced: Vec<([u8; 32], u64, [u8; 16])> = records
            .iter()
            .filter(|r| !r.deleted && r.kind == ItemKind::File && is_unmaterialised(r))
            .filter_map(|r| Some((r.content_hash?, r.size, *r.item_id.as_bytes())))
            .collect();
        for (path, file) in &disk.files {
            if file_record_paths.contains(path.as_str()) || moved_to.contains(path) {
                continue;
            }
            let (disk_path, mtime) = (file.disk.clone(), file.mtime_ns);
            let bytes = match self.ports.fs.read(&disk_path) {
                Ok(bytes) => bytes,
                Err(FsError::NotFound(_)) => continue,
                Err(error) => return Err(error.into()),
            };
            let hash = hash_of(&bytes);
            if !undelete.contains_key(path) {
                if let Some(at) = unplaced
                    .iter()
                    .position(|(h, size, _)| *h == hash && *size == bytes.len() as u64)
                {
                    unplaced.remove(at);
                    continue;
                }
            }
            let (item, base_version, extra) = match undelete.get(path) {
                Some(u) => (u.item, u.version, u.extra.clone()),
                None => {
                    // An interrupted upload of this very content keeps its item (С1, Д6).
                    let resumed = uploads
                        .values()
                        .find(|u| {
                            u.content_hash == hash
                                && u.size == bytes.len() as u64
                                && !state.items.contains_key(u.item_id.as_bytes())
                                && !taken_items.contains(u.item_id.as_bytes())
                        })
                        .map(|u| u.item_id);
                    let item = match resumed {
                        Some(item) => item,
                        None => ItemId::random(&mut *self.ports.rng),
                    };
                    (item, 0, BTreeMap::new())
                }
            };
            taken_items.insert(*item.as_bytes());
            let stand_in = ItemRecord {
                item_id: item,
                kind: ItemKind::File,
                path: path.clone(),
                content_hash: None,
                size: 0,
                mtime_ns: 0,
                version: base_version,
                body_id: None,
                deleted: false,
                newer_format: false,
                extra,
            };
            if let Some(out) = self.file_out(
                &stand_in,
                path,
                &disk_path,
                mtime,
                true,
                &mut uploads,
                &mut skipped,
                report,
                Some(bytes),
            )? {
                outs.push(out);
            }
        }
        for (path, dir) in &disk.dirs {
            if !dir.empty || folder_record_paths.contains(path.as_str()) || moved_to.contains(path)
            {
                continue;
            }
            let item = ItemId::random(&mut *self.ports.rng);
            let stand_in = ItemRecord {
                item_id: item,
                kind: ItemKind::Folder,
                path: path.clone(),
                content_hash: None,
                size: 0,
                mtime_ns: 0,
                version: 0,
                body_id: None,
                deleted: false,
                newer_format: false,
                extra: BTreeMap::new(),
            };
            let header = folder_header(&stand_in, path.clone(), 1, false);
            if canonical_header_json(&header).is_err() {
                skipped.push(UnsyncedRecord {
                    path: path.clone(),
                    reason: UnsyncedReason::ExcludedPath,
                });
                continue;
            }
            let mut after = stand_in.clone();
            after.version = 1;
            outs.push(Out {
                item,
                base_version: 0,
                header,
                blob: None,
                after,
            });
        }

        // Н9: without a subscription only deletions go, in commits of their own (Н4); the rest
        // waits with the reason, and its begun uploads stay.
        if report.limits.subscription_required {
            outs = only_deletions(outs, &mut skipped);
        }

        // Uploads that no change of this pass refers to are forgotten: the file changed again or
        // is gone (the server removes the orphaned body itself, П25).
        let used: BTreeSet<[u8; 16]> = outs
            .iter()
            .filter_map(|out| out.blob)
            .map(|blob| *blob.as_bytes())
            .collect();
        let stale: Vec<StateOp> = uploads
            .keys()
            .filter(|key| !used.contains(*key))
            .map(|key| StateOp::RemoveUpload(BodyId::from_bytes(*key)))
            .collect();
        if !stale.is_empty() && !report.limits.subscription_required {
            self.ports.state.apply(&stale)?;
            // Д75: a begun body nobody will commit gives its place back at once. By possibility:
            // a failing call is not a failing pass, the cleanup of the server (П25) comes anyway.
            for op in &stale {
                if let StateOp::RemoveUpload(blob) = op {
                    let _ = self.ports.remote.blob_delete(blob);
                }
            }
        }

        // Folders first, then by path: a folder rename that needs several commits sends the
        // folder record first (Д50).
        outs.sort_by(|a, b| {
            let rank = |o: &Out| u8::from(o.header.kind == ItemKind::File);
            rank(a)
                .cmp(&rank(b))
                .then_with(|| a.header.path.cmp(&b.header.path))
        });
        let limit = (info.max_commit_items as usize).clamp(1, MAX_COMMIT_ENTRIES);
        let mut held = false;
        for chunk in split_commits(&outs, limit) {
            if held {
                // A commit refused for lack of room is still the record of what is being sent
                // (С2, Д7): nothing else may replace it in this pass.
                mark_waiting(chunk, UnsyncedReason::QuotaFull, &mut skipped);
                continue;
            }
            let mut chunk = chunk.to_vec();
            if report.limits.subscription_required {
                chunk = only_deletions(chunk, &mut skipped);
                if chunk.is_empty() {
                    continue;
                }
            }
            match self.commit_chunk(&chunk, report)? {
                ChunkOutcome::Sent => {}
                // Н9: a `403` on the commit; the deletions of the chunk go on alone.
                ChunkOutcome::NoSubscription => {
                    let deletions = only_deletions(chunk, &mut skipped);
                    if !deletions.is_empty() {
                        if let ChunkOutcome::NoRoom(_) = self.commit_chunk(&deletions, report)? {
                            held = true;
                        }
                    }
                }
                ChunkOutcome::TooLarge(reason) => {
                    mark_too_large(&chunk, &reason, &mut skipped);
                }
                ChunkOutcome::NoRoom(waiting) => {
                    held = true;
                    report.limits.quota_full = true;
                    mark_waiting(&waiting, UnsyncedReason::QuotaFull, &mut skipped);
                }
            }
        }

        let mut result = Scan {
            files: disk.files.clone(),
            dirs: disk.dirs.clone(),
            unsynced: disk.unsynced.clone(),
            blocked: disk.blocked.clone(),
            blocked_sizes: disk.blocked_sizes.clone(),
        };
        result.unsynced.extend(skipped);
        Ok(Some(result))
    }

    /// Builds the outgoing change of one file: uploads a body when the content is new.
    #[allow(clippy::too_many_arguments)]
    fn file_out(
        &mut self,
        record: &ItemRecord,
        path: &str,
        disk_path: &str,
        mtime_ns: i64,
        with_body: bool,
        uploads: &mut BTreeMap<[u8; 16], PendingUpload>,
        skipped: &mut Vec<UnsyncedRecord>,
        report: &mut CycleReport,
        prefetched: Option<Vec<u8>>,
    ) -> Res<Option<Out>> {
        let version = record.version + 1;
        let mut header = Header {
            format: 1,
            version,
            kind: ItemKind::File,
            path: path.to_string(),
            size: record.size,
            mtime_ms: mtime_ns / 1_000_000,
            content_hash: record.content_hash,
            body_id: record.body_id,
            deleted: false,
            extra: record.extra.clone(),
        };
        // A path the format cannot carry is not sent (Ф33).
        if canonical_header_json(&header).is_err() {
            skipped.push(UnsyncedRecord {
                path: path.to_string(),
                reason: UnsyncedReason::ExcludedPath,
            });
            return Ok(None);
        }
        // Н9: no subscription, nothing new or edited is sent; the file waits with the reason.
        if report.limits.subscription_required {
            skipped.push(UnsyncedRecord {
                path: path.to_string(),
                reason: UnsyncedReason::SubscriptionRequired,
            });
            return Ok(None);
        }
        let mut blob = record.body_id;
        if with_body {
            let bytes = match prefetched {
                Some(bytes) => bytes,
                None => match self.ports.fs.read(disk_path) {
                    Ok(bytes) => bytes,
                    // Gone since the listing: the next pass decides.
                    Err(FsError::NotFound(_)) => return Ok(None),
                    Err(error) => return Err(error.into()),
                },
            };
            // Header and body are made of the same bytes (Д12).
            let hash = hash_of(&bytes);
            let size = bytes.len() as u64;
            if size > self.config.max_file_bytes {
                skipped.push(UnsyncedRecord {
                    path: path.to_string(),
                    reason: UnsyncedReason::TooBigForMemory,
                });
                return Ok(None);
            }
            // Г8 б, Г9: what is sent is the base once the commit is accepted; it is kept before
            // the commit leaves, under its own hash, so a commit that is not accepted harms
            // nothing.
            if base_eligible(path, &bytes) {
                self.ports.state.base_put(&record.item_id, &hash, &bytes)?;
            }
            // Д74, Д75: the forecast. The server decides in the end (Д76); a wrong forecast only
            // costs one pass.
            let sealed_len = sealed_body_len(size).unwrap_or(u64::MAX);
            if sealed_len > report.limits.max_file_bytes {
                skipped.push(UnsyncedRecord {
                    path: path.to_string(),
                    reason: UnsyncedReason::TooLarge {
                        max_bytes: report.limits.max_file_bytes,
                        source: report.limits.max_file_source,
                    },
                });
                return Ok(None);
            }
            // The credit (П56-б): the current body of the item is replaced by this one.
            let replaces =
                (record.version > 0 && record.body_id.is_some()).then_some(record.item_id);
            let credit = match (replaces, record.size) {
                (Some(_), old) => sealed_body_len(old).unwrap_or(0),
                _ => 0,
            };
            let growth = sealed_len.saturating_sub(credit);
            let resuming = uploads
                .values()
                .any(|u| u.item_id == record.item_id && u.content_hash == hash && u.size == size);
            // A body already begun is already counted by the server (pending).
            if !resuming {
                if let Some(free) = report.limits.free_bytes {
                    if growth > free {
                        report.limits.quota_full = true;
                        skipped.push(UnsyncedRecord {
                            path: path.to_string(),
                            reason: UnsyncedReason::QuotaFull,
                        });
                        return Ok(None);
                    }
                }
            }
            let body = match self.upload(
                &record.item_id,
                &bytes,
                hash,
                uploads,
                replaces.as_ref(),
                &report.limits,
            )? {
                Ok(body) => body,
                Err(reason) => {
                    if reason == UnsyncedReason::QuotaFull {
                        report.limits.quota_full = true;
                    }
                    // Н9: the answer holds for the whole account; the other files are not tried.
                    if reason == UnsyncedReason::SubscriptionRequired {
                        report.limits.subscription_required = true;
                    }
                    skipped.push(UnsyncedRecord {
                        path: path.to_string(),
                        reason,
                    });
                    return Ok(None);
                }
            };
            if !resuming {
                if let Some(free) = report.limits.free_bytes.as_mut() {
                    *free = free.saturating_sub(growth);
                }
            }
            report.uploaded += 1;
            header.size = size;
            header.content_hash = Some(hash);
            header.body_id = Some(body);
            blob = Some(body);
        }
        let mut after = record.clone();
        after.path = path.to_string();
        after.version = version;
        after.size = header.size;
        after.content_hash = header.content_hash;
        after.body_id = header.body_id;
        after.deleted = false;
        after.mtime_ns = mtime_ns;
        Ok(Some(Out {
            item: record.item_id,
            base_version: record.version,
            header,
            blob,
            after,
        }))
    }

    /// Uploads a body and returns its id; picks up an interrupted upload of the same content
    /// (С1, Д6).
    fn upload(
        &mut self,
        item: &ItemId,
        bytes: &[u8],
        hash: [u8; 32],
        uploads: &mut BTreeMap<[u8; 16], PendingUpload>,
        replaces: Option<&ItemId>,
        limits: &PassLimits,
    ) -> Res<Result<BodyId, UnsyncedReason>> {
        let size = bytes.len() as u64;
        let existing = uploads
            .values()
            .find(|u| u.item_id == *item && u.content_hash == hash && u.size == size)
            .cloned();
        let (blob_id, prefix) = match existing {
            Some(upload) => (upload.blob_id, upload.nonce_prefix),
            None => {
                let mut ops: Vec<StateOp> = Vec::new();
                for old in uploads.values().filter(|u| u.item_id == *item) {
                    ops.push(StateOp::RemoveUpload(old.blob_id));
                }
                uploads.retain(|_, u| u.item_id != *item);
                let blob_id = BodyId::random(&mut *self.ports.rng);
                let mut prefix = [0u8; 19];
                self.ports.rng.fill(&mut prefix);
                let upload = PendingUpload {
                    blob_id,
                    item_id: *item,
                    content_hash: hash,
                    size,
                    nonce_prefix: prefix,
                };
                ops.push(StateOp::PutUpload(upload.clone()));
                self.ports.state.apply(&ops)?;
                uploads.insert(*blob_id.as_bytes(), upload);
                (blob_id, prefix)
            }
        };
        let sealed = seal_body(
            &self.config.vk,
            &blob_id,
            bytes,
            &mut FixedRandom::new(&prefix),
        )?;
        debug_assert_eq!(Some(sealed.len() as u64), sealed_body_len(size).ok());
        let state = match self
            .ports
            .remote
            .blob_start(&blob_id, sealed.len() as u64, replaces)
        {
            Ok(state) => state,
            // Д76: a refusal by a limit is the same as the forecast; the begun record is dropped
            // (the server has nothing) and the pass goes on.
            Err(RemoteError::Rejected { code: reason, .. }) if reason == code::BLOB_TOO_LARGE => {
                uploads.remove(blob_id.as_bytes());
                self.ports
                    .state
                    .apply(&vec![StateOp::RemoveUpload(blob_id)])?;
                return Ok(Err(UnsyncedReason::TooLarge {
                    max_bytes: limits.max_file_bytes,
                    source: limits.max_file_source,
                }));
            }
            Err(RemoteError::Rejected { code: reason, .. }) if reason == code::QUOTA_EXCEEDED => {
                uploads.remove(blob_id.as_bytes());
                self.ports
                    .state
                    .apply(&vec![StateOp::RemoveUpload(blob_id)])?;
                return Ok(Err(UnsyncedReason::QuotaFull));
            }
            // Н9: the begun record stays, so that the upload goes on once the subscription is
            // there; this is a result, not a failure.
            Err(RemoteError::Rejected { code: reason, .. })
                if reason == code::SUBSCRIPTION_REQUIRED =>
            {
                return Ok(Err(UnsyncedReason::SubscriptionRequired));
            }
            Err(error) => return Err(error.into()),
        };
        if !state.complete {
            for (index, part) in sealed.chunks(PART_SIZE as usize).enumerate() {
                if !state.uploaded.contains(&(index as u64)) {
                    match self
                        .ports
                        .remote
                        .blob_put_part(&blob_id, index as u64, part)
                    {
                        Ok(()) => {}
                        Err(error) if is_subscription(&error) => {
                            return Ok(Err(UnsyncedReason::SubscriptionRequired));
                        }
                        Err(error) => return Err(error.into()),
                    }
                }
            }
            match self.ports.remote.blob_complete(&blob_id) {
                Ok(_) => {}
                Err(error) if is_subscription(&error) => {
                    return Ok(Err(UnsyncedReason::SubscriptionRequired));
                }
                Err(error) => return Err(error.into()),
            }
        }
        Ok(Ok(blob_id))
    }

    /// One commit, written to the state before it is sent (С2, Д7).
    fn commit_chunk(&mut self, chunk: &[Out], report: &mut CycleReport) -> Res<ChunkOutcome> {
        let mut items = Vec::with_capacity(chunk.len());
        let mut after = Vec::with_capacity(chunk.len());
        for out in chunk {
            let header = seal_header(
                &self.config.vk,
                &self.config.space_id,
                &out.item,
                &out.header,
                &mut *self.ports.rng,
            )?;
            items.push(CommitItem {
                item_id: out.item,
                base_version: out.base_version,
                header,
                blob_id: out.blob,
                deleted: out.header.deleted,
            });
            after.push(out.after.clone());
        }
        let mut commit_id = [0u8; 16];
        self.ports.rng.fill(&mut commit_id);
        self.ports
            .state
            .apply(&vec![StateOp::SetCommit(Some(PendingCommit {
                commit_id,
                items: items.clone(),
                after: after.clone(),
            }))])?;
        match self.ports.remote.commit(&commit_id, &items) {
            Ok(CommitReply::Accepted(_)) => {
                self.commit_accepted(&after, &items)?;
                Ok(ChunkOutcome::Sent)
            }
            Ok(CommitReply::Conflict(conflicts)) => {
                // An item the server no longer has (its deletion was cleaned up, П36) is not a
                // race: the base is forgotten, and the file, if it is still there, goes up as a
                // new item. Otherwise the same stale base would be refused for ever.
                let gone: Vec<StateOp> = conflicts
                    .iter()
                    .filter(|c| c.current_version == 0 && c.base_version > 0)
                    .map(|c| StateOp::RemoveItem(c.item_id))
                    .collect();
                if !gone.is_empty() {
                    self.ports.state.apply(&gone)?;
                }
                // Nothing was applied (П27): decide again with the new server state (Д7, Д10).
                self.ports.state.apply(&vec![StateOp::SetCommit(None)])?;
                Err(Flow::Retry)
            }
            // Д76, П60-3: refused as a whole, nothing was applied. The limit moved since the
            // forecast of this pass: read it again, the next pass judges every file anew.
            Err(RemoteError::Rejected { code: reason, .. }) if reason == code::BLOB_TOO_LARGE => {
                self.ports.state.apply(&vec![StateOp::SetCommit(None)])?;
                if let Ok(account) = self.ports.remote.account() {
                    if let Some(max) = account.max_file_bytes {
                        if max < report.limits.max_file_bytes {
                            report.limits.max_file_bytes = max;
                            report.limits.max_file_source = LimitSource::Plan;
                        }
                    }
                }
                Ok(ChunkOutcome::TooLarge(UnsyncedReason::TooLarge {
                    max_bytes: report.limits.max_file_bytes,
                    source: report.limits.max_file_source,
                }))
            }
            // Н9: refused as a whole; the changes with bodies keep their uploads and wait.
            Err(RemoteError::Rejected { code: reason, .. })
                if reason == code::SUBSCRIPTION_REQUIRED =>
            {
                self.ports.state.apply(&vec![StateOp::SetCommit(None)])?;
                report.limits.subscription_required = true;
                Ok(ChunkOutcome::NoSubscription)
            }
            // A body of the commit is gone from the server: nothing was applied, the record and
            // the begun uploads of these items go, and the pass is made again from the disk.
            Err(RemoteError::Rejected { code: reason, .. }) if reason == code::UNKNOWN_BLOB => {
                let state = self.ports.state.load()?;
                let mut ops = vec![StateOp::SetCommit(None)];
                for upload in state.uploads.values() {
                    if items.iter().any(|item| item.item_id == upload.item_id) {
                        ops.push(StateOp::RemoveUpload(upload.blob_id));
                    }
                }
                self.ports.state.apply(&ops)?;
                Err(Flow::Retry)
            }
            // П56-в: the record of what is being sent stays until it goes through.
            Err(RemoteError::Rejected { code: reason, .. }) if reason == code::QUOTA_EXCEEDED => {
                // Deletions, renames and folders never need room (Д75). A commit that mixes
                // them with growth is sent again in two: the first goes through, the second keeps
                // the record of what is being sent.
                let state = self.ports.state.load()?;
                let (grow, plain): (Vec<Out>, Vec<Out>) = chunk.iter().cloned().partition(|out| {
                    if out.blob.is_none() || out.header.deleted {
                        return false;
                    }
                    // Forecast per-item growth (П56-в): a rename reuses its body and a
                    // replacement may shrink it. The server can still refuse this forecast
                    // when another item shares the old body; keep that pending commit below.
                    let old_size = state
                        .items
                        .get(out.item.as_bytes())
                        .filter(|base| !base.deleted && base.body_id.is_some())
                        .and_then(|base| sealed_body_len(base.size).ok())
                        .unwrap_or(0);
                    sealed_body_len(out.header.size).unwrap_or(u64::MAX) > old_size
                });
                if grow.is_empty() || plain.is_empty() {
                    return Ok(ChunkOutcome::NoRoom(chunk.to_vec()));
                }
                self.ports.state.apply(&vec![StateOp::SetCommit(None)])?;
                match self.commit_chunk(&plain, report)? {
                    ChunkOutcome::Sent => self.commit_chunk(&grow, report),
                    // The forecast can differ from the server (for example, two items can
                    // reference one body). Never replace a still-pending plain commit.
                    ChunkOutcome::NoRoom(_) => Ok(ChunkOutcome::NoRoom(chunk.to_vec())),
                    refused @ (ChunkOutcome::TooLarge(_) | ChunkOutcome::NoSubscription) => {
                        Ok(refused)
                    }
                }
            }
            Err(error) => Err(error.into()),
        }
    }

    /// The commit is on the server: its bases become true and its uploads are done (Д6, Д7).
    pub(super) fn commit_accepted(
        &mut self,
        after: &[ItemRecord],
        items: &[CommitItem],
    ) -> Res<()> {
        let state: SyncState = self.ports.state.load()?;
        let mut ops: Vec<StateOp> = after.iter().cloned().map(StateOp::PutItem).collect();
        ops.push(StateOp::SetCommit(None));
        for item in items {
            for upload in state.uploads.values().filter(|u| u.item_id == item.item_id) {
                ops.push(StateOp::RemoveUpload(upload.blob_id));
            }
        }
        self.ports.state.apply(&ops)?;
        Ok(())
    }
}

/// How a commit ended when the server did not refuse it for a limit.
enum ChunkOutcome {
    Sent,
    /// Refused for the size of a body (`413`); the record of the commit is dropped.
    TooLarge(UnsyncedReason),
    /// Refused for the quota (`507`); only these changes still wait after a split commit.
    NoRoom(Vec<Out>),
    /// Refused for the subscription (`403`); the record of the commit is dropped (Н9).
    NoSubscription,
}

/// Н9: keeps the deletions of `outs`; every other change waits with the reason.
/// Most entries the engine puts in one commit (Т4).
const MAX_COMMIT_ENTRIES: usize = 1000;
/// Most bytes of request JSON the engine puts in one commit (Т4).
const MAX_COMMIT_BYTES: usize = 1024 * 1024;
/// Fields of an item besides the header in the request JSON, by estimate.
const ENTRY_OVERHEAD_BYTES: usize = 200;

/// Splits the outgoing entries, in order, into commits of at most `limit` entries and about
/// [`MAX_COMMIT_BYTES`] of request JSON (Т4). An entry always goes, however large.
fn split_commits(outs: &[Out], limit: usize) -> Vec<&[Out]> {
    let mut chunks = Vec::new();
    let (mut start, mut bytes) = (0, 0usize);
    for (index, out) in outs.iter().enumerate() {
        let size = header_size_estimate(out) * 2 + ENTRY_OVERHEAD_BYTES;
        if index > start && (index - start >= limit || bytes + size > MAX_COMMIT_BYTES) {
            chunks.push(&outs[start..index]);
            start = index;
            bytes = 0;
        }
        bytes += size;
    }
    if start < outs.len() {
        chunks.push(&outs[start..]);
    }
    chunks
}

/// The size of the sealed header of an entry: the canonical JSON (path, fixed fields, hash)
/// padded to 256 bytes (Ф17) plus the envelope head and tag.
fn header_size_estimate(out: &Out) -> usize {
    let json = out.header.path.len() * 2 + 260 + out.header.extra.len() * 40;
    json.div_ceil(256) * 256 + 64
}

fn only_deletions(outs: Vec<Out>, skipped: &mut Vec<UnsyncedRecord>) -> Vec<Out> {
    let (deletions, rest): (Vec<Out>, Vec<Out>) =
        outs.into_iter().partition(|out| out.header.deleted);
    for out in rest {
        skipped.push(UnsyncedRecord {
            path: out.header.path,
            reason: UnsyncedReason::SubscriptionRequired,
        });
    }
    deletions
}

/// Whether the server refused for the lack of a subscription (Н4).
fn is_subscription(error: &RemoteError) -> bool {
    matches!(error, RemoteError::Rejected { code: reason, .. } if reason == code::SUBSCRIPTION_REQUIRED)
}

/// The files of a refused commit that carry a body wait on disk with the reason.
fn mark_waiting(chunk: &[Out], reason: UnsyncedReason, skipped: &mut Vec<UnsyncedRecord>) {
    for out in chunk
        .iter()
        .filter(|out| out.blob.is_some() && !out.header.deleted)
    {
        skipped.push(UnsyncedRecord {
            path: out.header.path.clone(),
            reason: reason.clone(),
        });
    }
}

/// After a `413` of a commit: the bodies over the limit as the account now says; when the
/// account cannot say which, every body of the commit waits (the next pass judges each anew).
fn mark_too_large(chunk: &[Out], reason: &UnsyncedReason, skipped: &mut Vec<UnsyncedRecord>) {
    let UnsyncedReason::TooLarge { max_bytes, .. } = reason else {
        return mark_waiting(chunk, reason.clone(), skipped);
    };
    let over: Vec<&Out> = chunk
        .iter()
        .filter(|out| out.blob.is_some() && !out.header.deleted)
        .filter(|out| sealed_body_len(out.header.size).map_or(true, |len| len > *max_bytes))
        .collect();
    if over.is_empty() {
        return mark_waiting(chunk, reason.clone(), skipped);
    }
    for out in over {
        skipped.push(UnsyncedRecord {
            path: out.header.path.clone(),
            reason: reason.clone(),
        });
    }
}

fn folder_header(record: &ItemRecord, path: String, version: u64, deleted: bool) -> Header {
    Header {
        format: 1,
        version,
        kind: ItemKind::Folder,
        path,
        size: 0,
        mtime_ms: 0,
        content_hash: None,
        body_id: None,
        deleted,
        extra: record.extra.clone(),
    }
}

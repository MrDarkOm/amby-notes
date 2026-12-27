# Your notes: where they are, copies, second device

[Русская версия](your-data.ru.md)

A short guide for people who use Amby. It says where your notes are kept, how to move to another
device, and what to do when something goes wrong.

## 1. Where your notes are

**On a computer**, a vault is an ordinary folder that you chose. Notes are Markdown files and
attachments lie next to them. Removing or updating Amby does not touch this folder.

**On Android**, a vault is kept in the private storage of the app. Other apps and the file manager
cannot see it.

> [!WARNING]
> **Uninstalling Amby on Android, or clearing its data, deletes the notes kept there.** Android does
> not include them in its own backup, and the phone version has no export yet. Before you uninstall:
>
> 1. Switch on synchronization and wait for "Everything is synchronised".
> 2. That message does not cover every file. If the synchronization card has the list "Only on this
>    computer", open it: the files there, for example those over 30 MB, exist only on the phone and will
>    be lost.
> 3. Check your notes and attachments on another device. The version history of the phone is lost.

The hidden folder `.amby` in a vault holds the history, the archive, recovery copies and settings.
Do not delete it: only the search index in it can be rebuilt.

## 2. Copies

Synchronization is not a backup: a deletion travels to your other devices too. Keep a separate copy of
what matters.

- **On a computer**, close Amby and copy the whole vault folder, with `.amby`, to another disk. Do not
  open this copy in Amby as it is: if the vault was synchronized, synchronization may resume in the copy
  and change it. To bring the notes back, copy it to a new folder, rename `.amby/sync` there to
  `.amby/sync-before-restore`, and only then open the new folder.
- **Before the first synchronization** Amby makes a full copy of the vault by itself. It is in
  Settings → Synchronization → Backups. Amby deletes it 14 days after the first successful sync. The
  copy is on the same computer, so it does not help if the disk fails.
- **To restore that copy**, choose Restore… and a folder. Amby checks the files and creates a separate
  vault. The original vault and the copy stay where they are.
- **On a phone** the copy made before synchronization cannot be restored yet, and uninstalling Amby
  deletes it.

## 3. Updates

**On a computer** Amby updates itself. The vault stays in its folder.

**On Android** Amby finds a new version and Android asks you to confirm the installation. Install the
update over the app and do not uninstall the old version first. If Android refuses the update because
of a different signature, stop: uninstalling would delete the notes on the phone. Synchronize them
first.

If a notice says that the database format has been updated, choose Update data. Amby makes a copy
first. Until then the databases are read-only and the notes work as usual.

## 4. A second device

You need an account on a sync server: the Amby server, where the administrator grants access, or
[your own](https://github.com/MrDarkOm/AmbyNotes-SelfHost). Notes are encrypted on your device, and
the server cannot read them.

**On the first device**

1. Open the vault, then Settings → Synchronization, and sign in or create an account.
2. Save the recovery code apart from the vault. If you lose both the password and this code, nobody
   can bring back the data on the server.
3. Choose Create a new one, then Switch on synchronization. Wait for "Everything is synchronised".

**On the second device**

1. On a computer, create or open an **empty** vault. A phone has one vault of its own.
2. Settings → Synchronization, sign in with the same account.
3. Choose Connect an existing one, pick the same space, and switch on synchronization.

If the vault on the second device is not empty, its notes are added to the space and reach your other
devices. Where two different files have the same name in the same folder, both are kept as a conflict.

Files over 30 MB, symbolic links and the folders `.git`, `.obsidian` and `.trash` are not synchronized.
The version history of each device stays on that device. The archive is synchronized: what you move to
it, or delete from it, changes on the other devices too. Large files and links are listed under "Only on
this computer", other files that were left out under "Not synchronised".

Do not keep the same vault in iCloud, Dropbox or a similar service while Amby synchronizes it: two
services changing the same files cause conflicts.

## 5. When a note was changed in two places

If a synchronized note was edited in different places, Amby joins the edits by itself. If they touch the
same text, it does not choose for you: both versions are kept until you decide.

**The same text changed on two devices.** A notice appears in the bell and in Settings → Synchronization →
Conflicts. Open it, compare the versions and choose.

**Changed by another program on the same computer** while you had unsaved edits. Autosave is paused.
Choose Resolve conflict:

| Choice                        | What happens                                                       |
| ----------------------------- | ------------------------------------------------------------------ |
| Save text from Amby           | Your text replaces the file on disk                                |
| Load text from disk           | The file replaces the text in the tab; your unsaved edits are lost |
| Save edits as a separate file | Your text goes into a copy next to the note; the conflict stays    |
| Merge manually                | Both texts are put into the note, and you edit them                |

If you are not sure, start with Save edits as a separate file.

## 6. Getting text back

- **An older version of a note:** Version history of the note.
- **A deleted note:** by default it is in the system trash of your computer. It is in the archive only if
  you archived it, or if File deletion in the settings is set to Move to the archive. A note deleted with
  Delete permanently is in neither place.
- **A note deleted on a phone:** a phone has no system trash, so Amby offers to move the note to the
  archive instead.
- **A note deleted while synchronization was on:** the Cloud button in the archive shows files deleted on
  the server. They are kept there for a limited time.
- **Restoring from the archive** never replaces a file: if the place is taken, the note gets a new name.
- **After a crash:** Amby offers "An unsaved version was found". Choose Restore to put that text into
  the note. Until you answer, the note is read-only.
- **"Recovered after a crash" in the archive:** half-saved files. Restore as a copy keeps the text and
  replaces nothing.
- **"The note could not be saved":** do not close Amby. Free some space or check the access to the
  folder, then choose Save now.

## 7. A database is read-only

- **An earlier change was not finished.** The notice "Some databases are read-only" opens the archive.
  Under "Unfinished operations" choose Try again. If it does not help, close and open the vault. Show
  the data opens the folder with the kept data. Do not delete it.
- **The database was saved by a newer version.** Update Amby on this device.
- **The format was updated.** Choose Update data (section 3).

The rows are ordinary notes, so they can be opened and copied all the while.

## 8. Plugins

Plugins are managed on a computer. Settings → Plugins → Browse shows the catalogue. Add your own plugin installs one from a file or a
GitHub repository.

A plugin gets full access to your vault and the internet. Amby does not check third-party plugins, and
they stay off until you allow them. Install only those whose author you trust. If something breaks
after an installation, turn on Safe mode: it switches off all plugins and removes nothing.

Excalidraw drawings and the creative workshop are now separate plugins. Without its plugin a file stays
as it is, and an Excalidraw drawing can still be read as source text.

## 9. Your own sync server

The [AmbyNotes-SelfHost](https://github.com/MrDarkOm/AmbyNotes-SelfHost) repository has the
instructions. The app and the server must speak the same protocol version, now version 1. If they do
not, synchronization stops with "The server is of another version", and nothing is deleted. Update the
older side.

Use HTTPS. The option without it is only for a home or office network that you trust. Back up the
server before updating it. Its copy is encrypted: without the password or the recovery code it is of
no use.

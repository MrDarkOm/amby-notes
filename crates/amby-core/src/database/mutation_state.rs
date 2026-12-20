use crate::database::failure::{Refusal, ValueRefusal};
use crate::lock_util::LockExt;
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

use super::mutations::{DatabaseValueBatchRequest, DatabaseValueBatchResult};

#[derive(Clone)]
struct CompletedMutation {
    request: DatabaseValueBatchRequest,
    result: DatabaseValueBatchResult,
}

#[derive(Default)]
pub struct DatabaseMutationState {
    completed: Mutex<HashMap<(u64, String), CompletedMutation>>,
    order: Mutex<VecDeque<(u64, String)>>,
}

impl DatabaseMutationState {
    pub fn get(
        &self,
        generation: u64,
        request: &DatabaseValueBatchRequest,
    ) -> Result<Option<DatabaseValueBatchResult>, Refusal> {
        let completed = self
            .completed
            .lock_or_recover()
            .get(&(generation, request.operation_id.clone()))
            .cloned();
        match completed {
            Some(completed) if completed.request != *request => Err(Refusal::value(
                ValueRefusal::OperationIdReused,
                "operationId was already used for a different batch",
            )),
            Some(completed) => Ok(Some(completed.result)),
            None => Ok(None),
        }
    }

    pub fn remember(
        &self,
        generation: u64,
        request: DatabaseValueBatchRequest,
        result: DatabaseValueBatchResult,
    ) {
        let key = (generation, result.operation_id.clone());
        self.completed
            .lock_or_recover()
            .insert(key.clone(), CompletedMutation { request, result });
        let mut order = self.order.lock_or_recover();
        order.retain(|candidate| candidate != &key);
        order.push_back(key);
        while order.len() > 512 {
            let Some(oldest) = order.pop_front() else {
                break;
            };
            self.completed.lock_or_recover().remove(&oldest);
        }
    }

    pub fn reset_for_generation(&self, generation: u64) {
        self.completed
            .lock_or_recover()
            .retain(|(stored_generation, _), _| *stored_generation == generation);
        self.order
            .lock_or_recover()
            .retain(|(stored_generation, _)| *stored_generation == generation);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_operation_id_returns_only_for_the_same_request() {
        let state = DatabaseMutationState::default();
        let request = DatabaseValueBatchRequest {
            expected_generation: 7,
            database_id: "db-1".to_owned(),
            operation_id: "op-1".to_owned(),
            cells: Vec::new(),
        };
        let result = DatabaseValueBatchResult {
            operation_id: "op-1".to_owned(),
            database_id: "db-1".to_owned(),
            revisions: Vec::new(),
            warnings: Vec::new(),
        };
        state.remember(7, request.clone(), result.clone());
        assert_eq!(state.get(7, &request), Ok(Some(result)));
        let mut different = request.clone();
        different.database_id = "db-2".to_owned();
        crate::database::failure::check_refusal(
            state.get(7, &different).unwrap_err(),
            "databaseValueBatchFailed",
            "operationId was already used for a different batch",
            "failed",
            "operationIdReused",
        );
        state.reset_for_generation(8);
        assert_eq!(state.get(7, &request), Ok(None));
    }
}

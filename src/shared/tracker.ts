/** Where a state sits in an item's life. `review` is work that is done but not accepted (Azure DevOps "Resolved"): it counts as in progress, and is never a target for "move to In Progress". */
export type StateCategory = 'todo' | 'doing' | 'review' | 'done' | 'removed';

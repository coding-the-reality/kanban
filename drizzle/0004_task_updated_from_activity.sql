-- Edits to criteria, refs, dependencies and threads used to leave task.updated_at alone: catch it up from the audit trail.
UPDATE `task` SET `updated_at` = (SELECT max(`at`) FROM `activity` WHERE `activity`.`task_id` = `task`.`id`)
WHERE (SELECT max(`at`) FROM `activity` WHERE `activity`.`task_id` = `task`.`id`) > `updated_at`;

CREATE TABLE `path_claim` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`agent` text NOT NULL,
	`owner` text,
	`paths` text NOT NULL,
	`reason` text NOT NULL,
	`task_id` integer,
	`minutes` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `path_claim_agent` ON `path_claim` (`project_id`,`agent`);--> statement-breakpoint
CREATE INDEX `path_claim_task` ON `path_claim` (`task_id`);
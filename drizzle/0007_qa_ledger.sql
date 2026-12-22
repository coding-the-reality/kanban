CREATE TABLE `qa_case` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`domain` text NOT NULL,
	`risk` text DEFAULT 'medium' NOT NULL,
	`preconditions` text DEFAULT '' NOT NULL,
	`steps` text NOT NULL,
	`expected` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`duplicate_of` integer,
	`candidates` text DEFAULT '[]' NOT NULL,
	`canary` integer DEFAULT false NOT NULL,
	`canary_verdict` text,
	`canary_defect_task_id` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qa_case_number_uq` ON `qa_case` (`project_id`,`number`);--> statement-breakpoint
CREATE TABLE `qa_config` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`settings` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `qa_cover` (
	`case_id` integer NOT NULL,
	`item_id` integer NOT NULL,
	`dimension` text NOT NULL,
	`hash` text,
	PRIMARY KEY(`case_id`, `item_id`, `dimension`),
	FOREIGN KEY (`case_id`) REFERENCES `qa_case`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `qa_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `qa_cover_item` ON `qa_cover` (`item_id`);--> statement-breakpoint
CREATE TABLE `qa_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`domain` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`path` text,
	`anchor` text,
	`source` text,
	`quote` text,
	`detail` text DEFAULT '' NOT NULL,
	`hash` text,
	`risk` text DEFAULT 'medium' NOT NULL,
	`origin` text NOT NULL,
	`created_by` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qa_item_name_uq` ON `qa_item` (`project_id`,`kind`,`name`);--> statement-breakpoint
CREATE TABLE `qa_link` (
	`from_case_id` integer NOT NULL,
	`to_case_id` integer NOT NULL,
	`kind` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`from_case_id`, `to_case_id`, `kind`),
	FOREIGN KEY (`from_case_id`) REFERENCES `qa_case`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_case_id`) REFERENCES `qa_case`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `qa_read` (
	`project_id` integer NOT NULL,
	`agent` text NOT NULL,
	`path` text NOT NULL,
	`anchor` text NOT NULL,
	`hash` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `agent`, `path`, `anchor`),
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `qa_result` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`case_id` integer NOT NULL,
	`snapshot` text NOT NULL,
	`verdict` text DEFAULT 'pending' NOT NULL,
	`executor` text,
	`lease_expires_at` integer,
	`evidence` text,
	`notes` text,
	`blocked_by` integer,
	`defect_task_id` integer,
	`executed_at` integer,
	`sampled` integer DEFAULT false NOT NULL,
	`verifier` text,
	`verify_lease_expires_at` integer,
	`verify_verdict` text,
	`verify_evidence` text,
	`verified_at` integer,
	`canary_breach` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `qa_run`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `qa_case`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`defect_task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qa_result_run_case_uq` ON `qa_result` (`run_id`,`case_id`);--> statement-breakpoint
CREATE TABLE `qa_run` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`number` integer NOT NULL,
	`name` text NOT NULL,
	`build` text NOT NULL,
	`retest_of` integer,
	`status` text DEFAULT 'open' NOT NULL,
	`created_by` text NOT NULL,
	`closed_at` integer,
	`gate` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qa_run_number_uq` ON `qa_run` (`project_id`,`number`);--> statement-breakpoint
CREATE TABLE `qa_slice` (
	`task_id` integer PRIMARY KEY NOT NULL,
	`project_id` integer NOT NULL,
	`domain` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `qa_waiver` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_id` integer NOT NULL,
	`dimension` text NOT NULL,
	`reason` text NOT NULL,
	`by` text NOT NULL,
	`approved_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `qa_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qa_waiver_cell_uq` ON `qa_waiver` (`item_id`,`dimension`);
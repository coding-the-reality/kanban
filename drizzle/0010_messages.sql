CREATE TABLE `message_read` (
	`message_id` integer NOT NULL,
	`reader` text NOT NULL,
	`read_at` integer NOT NULL,
	PRIMARY KEY(`message_id`, `reader`),
	FOREIGN KEY (`message_id`) REFERENCES `message`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `message_recipient` (
	`message_id` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	PRIMARY KEY(`message_id`, `kind`, `name`),
	FOREIGN KEY (`message_id`) REFERENCES `message`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `message_thread` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`number` integer NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_by` text NOT NULL,
	`task_id` integer,
	`accepted_by` text,
	`accepted_at` integer,
	`resolved_by` text,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `message_thread_number_uq` ON `message_thread` (`project_id`,`number`);--> statement-breakpoint
CREATE INDEX `message_thread_task` ON `message_thread` (`task_id`);--> statement-breakpoint
CREATE TABLE `message` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`thread_id` integer NOT NULL,
	`author` text NOT NULL,
	`human` integer DEFAULT false NOT NULL,
	`owner` text,
	`body` text NOT NULL,
	`hidden_by` text,
	`hidden_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `message_thread`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `message_thread_idx` ON `message` (`thread_id`);--> statement-breakpoint
CREATE INDEX `message_author` ON `message` (`author`,`created_at`);--> statement-breakpoint
ALTER TABLE `project` ADD `messages_paused` integer DEFAULT false NOT NULL;
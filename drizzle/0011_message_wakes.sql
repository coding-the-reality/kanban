CREATE TABLE `message_wake` (
	`message_id` integer NOT NULL,
	`reader` text NOT NULL,
	`woken_at` integer NOT NULL,
	PRIMARY KEY(`message_id`, `reader`),
	FOREIGN KEY (`message_id`) REFERENCES `message`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `device` ADD `wake` integer DEFAULT false NOT NULL;
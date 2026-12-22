PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_qa_link` (
	`from_case_id` integer NOT NULL,
	`to_case_id` integer NOT NULL,
	`kind` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`from_case_id`, `to_case_id`, `kind`, `position`),
	FOREIGN KEY (`from_case_id`) REFERENCES `qa_case`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_case_id`) REFERENCES `qa_case`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_qa_link`("from_case_id", "to_case_id", "kind", "position") SELECT "from_case_id", "to_case_id", "kind", "position" FROM `qa_link`;--> statement-breakpoint
DROP TABLE `qa_link`;--> statement-breakpoint
ALTER TABLE `__new_qa_link` RENAME TO `qa_link`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
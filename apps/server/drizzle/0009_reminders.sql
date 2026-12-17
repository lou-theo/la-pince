CREATE TABLE `reminders` (
	`group_id` text NOT NULL,
	`member_id` text NOT NULL,
	`kind` text NOT NULL,
	`day` integer NOT NULL,
	`operations` text NOT NULL,
	PRIMARY KEY(`group_id`, `member_id`, `kind`, `day`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `origin` text;--> statement-breakpoint
CREATE INDEX `operations_waiting` ON `operations` (`group_id`,`seq`) WHERE json_extract("operations"."content", '$.entry.version') = 3;--> statement-breakpoint
CREATE INDEX `revisions_operations` ON `revisions` (`operation_id`,`seq`);
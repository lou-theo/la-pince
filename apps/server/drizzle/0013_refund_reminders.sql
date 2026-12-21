CREATE TABLE `refund_reminders` (
	`group_id` text NOT NULL,
	`member_id` text NOT NULL,
	`since` integer NOT NULL,
	`last` integer NOT NULL,
	PRIMARY KEY(`group_id`, `member_id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `groups` ADD `refund_threshold` integer DEFAULT 5000 NOT NULL;
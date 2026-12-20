CREATE TABLE `refund_requests` (
	`group_id` text NOT NULL,
	`creditor_id` text NOT NULL,
	`debtor_id` text NOT NULL,
	`day` integer NOT NULL,
	`requested_at` integer NOT NULL,
	`previous_day` integer,
	`previous_requested_at` integer,
	PRIMARY KEY(`group_id`, `creditor_id`, `debtor_id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);

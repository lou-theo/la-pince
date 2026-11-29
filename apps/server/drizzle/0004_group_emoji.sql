CREATE TABLE `group_emoji` (
	`group_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`keywords` text NOT NULL,
	`image` text,
	`deleted` integer DEFAULT false NOT NULL,
	`replacement` text,
	PRIMARY KEY(`group_id`, `id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `group_emoji_names` ON `group_emoji` (`group_id`,`name_key`) WHERE "group_emoji"."deleted" = 0;
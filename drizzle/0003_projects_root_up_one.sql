-- The projects root moved up one level (D:\Projects\misc -> D:\Projects), so every stored
-- root-relative path gains a "misc/" prefix. Anchors and quotes are untouched. Activity is append-only history and keeps the old paths.
UPDATE `project` SET `doc_roots` = (SELECT json_group_array('misc/' || `value`) FROM (SELECT `value` FROM json_each(`project`.`doc_roots`) ORDER BY `key`));--> statement-breakpoint
UPDATE `project` SET `decision_source` = json_set(`decision_source`, '$.path', 'misc/' || json_extract(`decision_source`, '$.path')) WHERE json_extract(`decision_source`, '$.type') = 'table';--> statement-breakpoint
UPDATE `project` SET `decision_source` = json_set(`decision_source`, '$.dir', 'misc/' || json_extract(`decision_source`, '$.dir')) WHERE json_extract(`decision_source`, '$.type') = 'adr';--> statement-breakpoint
UPDATE `ref` SET `path` = 'misc/' || `path`;--> statement-breakpoint
UPDATE `doc` SET `path` = 'misc/' || `path`, `root` = 'misc/' || `root`;--> statement-breakpoint
UPDATE `decision` SET `path` = 'misc/' || `path` WHERE `path` != '';--> statement-breakpoint
UPDATE `doc_comment` SET `path` = 'misc/' || `path`;

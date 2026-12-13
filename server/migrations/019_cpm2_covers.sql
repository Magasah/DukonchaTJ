-- Свои обложки для машин CPM2 вместо картинок продавцов (на них был чужой водяной знак).
UPDATE products SET images = '["/catalog/cpm2/m5-f90-level-cover.webp"]' WHERE category_id = 'cpm2' AND images = '["/catalog/cpm2/m5-f90-level.webp"]';
UPDATE products SET images = '["/catalog/cpm2/g65-shtorm-cover.webp"]' WHERE category_id = 'cpm2' AND images = '["/catalog/cpm2/g65-shtorm.webp"]';
UPDATE products SET images = '["/catalog/cpm2/e63-desire-cover.webp"]' WHERE category_id = 'cpm2' AND images = '["/catalog/cpm2/e63-desire.webp"]';

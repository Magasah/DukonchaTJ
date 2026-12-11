CREATE TABLE sections (
 id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, nameRu TEXT NOT NULL, nameTj TEXT NOT NULL,
 position INTEGER NOT NULL, visible INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE brands (
 id INTEGER PRIMARY KEY, sectionId INTEGER NOT NULL REFERENCES sections(id),
 slug TEXT UNIQUE NOT NULL, nameRu TEXT NOT NULL, nameTj TEXT NOT NULL,
 descriptionRu TEXT NOT NULL DEFAULT '', descriptionTj TEXT NOT NULL DEFAULT '',
 logo TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL, visible INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE media (id TEXT PRIMARY KEY, content BLOB NOT NULL) STRICT;
CREATE TABLE products_next (
 id INTEGER PRIMARY KEY, category TEXT NOT NULL, nameRu TEXT NOT NULL, nameTj TEXT NOT NULL,
 amount INTEGER CHECK(amount > 0), stock INTEGER NOT NULL CHECK(stock >= 0), image TEXT NOT NULL,
 published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1)), demo INTEGER NOT NULL DEFAULT 1 CHECK(demo IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 0, brandId INTEGER REFERENCES brands(id),
 descriptionRu TEXT NOT NULL DEFAULT '', descriptionTj TEXT NOT NULL DEFAULT '',
 kind TEXT NOT NULL DEFAULT 'other', denomination TEXT NOT NULL DEFAULT '', region TEXT NOT NULL DEFAULT '',
 term TEXT NOT NULL DEFAULT '', delivery TEXT NOT NULL DEFAULT '', confirmed INTEGER NOT NULL DEFAULT 0,
 archived INTEGER NOT NULL DEFAULT 0, cover TEXT NOT NULL DEFAULT '',
 CHECK (published = 0 OR (demo = 1 AND amount IS NOT NULL AND archived = 0))
) STRICT;
INSERT INTO products_next (id,category,nameRu,nameTj,amount,stock,image,published,demo,revision)
 SELECT id,category,nameRu,nameTj,amount,stock,image,published,demo,revision FROM products;
DROP TABLE products;
ALTER TABLE products_next RENAME TO products;
CREATE VIEW storefront AS
 SELECT p.*, s.id AS sectionId, s.nameRu AS sectionRu, s.nameTj AS sectionTj,
 b.nameRu AS brandRu, b.nameTj AS brandTj, b.logo, b.descriptionRu AS brandDescriptionRu,
 b.descriptionTj AS brandDescriptionTj, s.position AS sectionOrder, b.position AS brandOrder
 FROM products p JOIN brands b ON p.brandId=b.id JOIN sections s ON s.id=b.sectionId
 WHERE p.published=1 AND p.demo=1 AND p.archived=0 AND b.visible=1 AND s.visible=1;

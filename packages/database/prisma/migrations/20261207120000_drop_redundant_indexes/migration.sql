-- Drops indexes that cost every write and serve no read: each is the same as,
-- or the leading column(s) of, a unique constraint or composite index that
-- stays on the table (docs/api-audit-2026-12.md, section 4).
-- IF EXISTS: the migration is safe on a database that never had one of them.
DROP INDEX IF EXISTS "inventory_items_variantId_idx";
DROP INDEX IF EXISTS "stock_movements_itemId_idx";
DROP INDEX IF EXISTS "configurations_productId_idx";
DROP INDEX IF EXISTS "orders_userId_idx";
DROP INDEX IF EXISTS "orders_status_idx";
DROP INDEX IF EXISTS "orders_isCompleted_idx";
DROP INDEX IF EXISTS "cart_items_cartId_idx";
DROP INDEX IF EXISTS "products_productId_idx";
DROP INDEX IF EXISTS "products_brand_idx";
DROP INDEX IF EXISTS "product_variants_productId_idx";
DROP INDEX IF EXISTS "product_images_productId_idx";
DROP INDEX IF EXISTS "idx_product_translation_product_language";
DROP INDEX IF EXISTS "product_specifications_productId_idx";
DROP INDEX IF EXISTS "idx_product_spec_product_language";
DROP INDEX IF EXISTS "categories_slug_idx";
DROP INDEX IF EXISTS "idx_category_translation_category_language";
DROP INDEX IF EXISTS "product_categories_productId_idx";
DROP INDEX IF EXISTS "discounts_code_idx";
DROP INDEX IF EXISTS "spec_groups_productId_idx";
DROP INDEX IF EXISTS "spec_items_groupId_idx";
DROP INDEX IF EXISTS "spec_measurements_itemId_idx";

-- Full-text indexes that were run by hand from add-performance-indexes.sql
-- (now deleted). No query uses to_tsvector, so nothing reads them.
DROP INDEX IF EXISTS "idx_product_name_fulltext";
DROP INDEX IF EXISTS "idx_product_brand_fulltext";
DROP INDEX IF EXISTS "idx_product_translation_name_fulltext";

-- FedEx labels created from the admin. Service role only. Safe to run twice.
create table if not exists shipping_labels (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete restrict,
  tracking_number text,                 -- null while FedEx is being asked
  service text not null,
  label_pdf text,                       -- base64 PDF from FedEx
  created_by uuid,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
-- One usable label per order: a double click cannot buy two.
create unique index if not exists shipping_labels_one_active on shipping_labels(order_id) where cancelled_at is null;
alter table shipping_labels enable row level security;
revoke all on shipping_labels from anon, authenticated;
grant all on shipping_labels to service_role;

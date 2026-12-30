-- Allow the "order delivered" customer email.
alter table email_outbox drop constraint email_outbox_kind_check;
alter table email_outbox add constraint email_outbox_kind_check
  check (kind in ('order_confirmation','order_shipped','order_delivered','refund_issued','admin_new_order','admin_low_stock','admin_needs_review','admin_test'));

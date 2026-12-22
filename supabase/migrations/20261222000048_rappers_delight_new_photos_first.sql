-- Rapper's Delight: the new box and cigar photos come first (card and product page). Idempotent.
update product_images set position = case path
    when '/images/sugarhill-rappers-delight-box.jpg' then 0
    when '/images/sugarhill-rappers-delight-cigar.jpg' then 1
    when '/images/sugarhill-box-open-new.jpg' then 2
    when '/images/sugarhill-band-closeup.jpg' then 3
    when '/images/sugarhill-box-closed.jpg' then 4
    when '/images/sugarhill-box-open.jpg' then 5
    else position
  end
where product_id = (select id from products where sku = 'SUGARHILL-RD-10');

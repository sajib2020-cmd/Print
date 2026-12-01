\set QUIET on
\pset tuples_only on
\pset format unaligned
create function public.expect(ok boolean, msg text) returns text language sql as $$ select case when ok then 'PASS ' else 'FAIL ' end || msg $$;
create function public.fails(q text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return true; end $$;
insert into auth.users values ('00000000-0000-0000-0000-0000000000aa'), ('00000000-0000-0000-0000-0000000000bb');
insert into public.admins values ('00000000-0000-0000-0000-0000000000aa');

set role anon;
insert into storage.objects values ('uploads', '2026-12-01/11111111-1111-4111-8111-111111111111/0-front.jpg');
select expect(true, 'customer can upload a file');
select expect(fails($q$insert into storage.objects values ('uploads','evil.exe')$q$), 'bad file name rejected');
select expect((select count(*) from storage.objects) = 0, 'customer cannot list files');
select expect(public.create_order('11111111-1111-4111-8111-111111111111','A','12ab34','id_card',2,'bw',
 '[{"path":"2026-12-01/11111111-1111-4111-8111-111111111111/0-front.jpg"}]') = 101, 'first token is 101');
select expect(public.create_order('11111111-1111-4111-8111-111111111111','A','1234','id_card',2,'bw','[]') = 101, 'retry returns same token');
select expect((select count(*) from public.orders) = 0, 'customer cannot read orders');
select expect(fails($q$insert into public.orders values (gen_random_uuid(),1,now(),'','','id_card',1,'bw','[]')$q$), 'customer cannot insert directly');
select expect(fails($q$insert into public.admins values ('00000000-0000-0000-0000-0000000000bb')$q$), 'cannot self-register as admin');
select expect(fails($q$select public.create_order('22222222-2222-4222-8222-222222222222','','','id_card',1,'bw','[{"path":"2026-12-01/22222222-2222-4222-8222-222222222222/0-front.jpg"}]')$q$), 'missing file rejected');
select expect(fails($q$select public.create_order('22222222-2222-4222-8222-222222222222','','','id_card',1,'bw','[{"path":"2026-12-01/11111111-1111-4111-8111-111111111111/0-front.jpg"}]')$q$), 'another order''s file rejected');
insert into storage.objects values ('uploads', '2026-12-01/33333333-3333-4333-8333-333333333333/0-page.pdf');
select expect(fails($q$select public.create_order('33333333-3333-4333-8333-333333333333','','','document',500,'bw','[{"path":"2026-12-01/33333333-3333-4333-8333-333333333333/0-page.pdf"}]')$q$), '500 copies rejected');
select expect(public.create_order('33333333-3333-4333-8333-333333333333','','','document',1,'color','[{"path":"2026-12-01/33333333-3333-4333-8333-333333333333/0-page.pdf"}]') = 102, 'second token is 102');

set role authenticated; set test.uid = '00000000-0000-0000-0000-0000000000bb';
select expect(not public.is_shop_admin() and (select count(*) from public.orders) = 0 and (select count(*) from storage.objects) = 0, 'other signed-in user sees nothing');
set test.uid = '00000000-0000-0000-0000-0000000000aa';
select expect(public.is_shop_admin() and (select count(*) from public.orders) = 2 and (select count(*) from storage.objects) = 2, 'admin sees orders and files');
select expect((select phone_last4 from public.orders where token = 101) = '1234', 'phone digits cleaned');
delete from storage.objects; delete from public.orders;
select expect((select count(*) from storage.objects) + (select count(*) from public.orders) = 0, 'admin can delete');

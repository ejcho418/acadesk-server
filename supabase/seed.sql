-- 더미 데이터입니다(실제 학생·선생님 정보 아님). students가 비어 있을 때만 입력해 기존 데이터를 덮어쓰지 않습니다.
-- 로그인 계정은 Auth가 필요하므로 여기서 만들지 않습니다. 앱에서 원장이 계정을 만든 뒤, 같은 이름의 선생님 행에 계정을 연결합니다.
begin;
lock table public.students in exclusive mode;
do $$ begin
if not exists(select 1 from public.students) then
  insert into public.students(name,school,grade,birth_year,student_phone,parent_phone,pay_method,pay_tel,partner,level) values
('한민준','가온초','초3',2016,'','010-0000-2000','결제선생','010-0000-2000','싹수학','mid'),
('송서연','가온초','초4',2015,'','010-0000-2001','결제선생','010-0000-2001','싹수학','hi'),
('안도윤','가온초','초4',2015,'','010-0000-2002','결제선생','010-0000-2002','','low'),
('박하은','가온초','초5',2014,'','010-0000-2003','결제선생','010-0000-2003','','mid'),
('류시우','가온초','초5',2014,'','010-0000-2004','현장결제','','',''),
('류지안','가온초','초5',2014,'','010-0000-2005','현장결제','','','hi'),
('윤예준','가온초','초6',2013,'','010-0000-2006','계좌이체','','싹수학','mid'),
('신수아','가온초','초6',2013,'','010-0000-2007','결제선생','010-0000-2007','','low'),
('송주원','한빛초','초6',2013,'','010-0000-2008','결제선생','010-0000-2008','','mid'),
('조지유','푸른초','초6',2013,'','010-0000-2009','결제선생','010-0000-2009','','hi'),
('류건우','가온초','초3',2016,'','010-0000-2010','현장결제','','','low'),
('송채원','푸른초','초5',2014,'','010-0000-2011','현장결제','','','mid'),
('권현우','별빛중','중1',2013,'010-0000-1012','010-0000-2012','결제선생','010-0000-2012','',''),
('윤소율','새봄중','중1',2013,'010-0000-1013','010-0000-2013','현장결제','','','hi'),
('한지호','별빛중','중1',2013,'010-0000-1014','010-0000-2014','결제선생','010-0000-2014','','mid'),
('최다은','별빛중','중1',2013,'010-0000-1015','010-0000-2015','결제선생','010-0000-2015','','low'),
('황유준','별빛중','중1',2013,'010-0000-1016','010-0000-2016','결제선생','010-0000-2016','','mid'),
('송나윤','별빛중','중2',2012,'010-0000-1017','010-0000-2017','결제선생','010-0000-2017','','hi'),
('황은우','별빛중','중2',2012,'010-0000-1018','010-0000-2018','결제선생','010-0000-2018','싹수학','low'),
('장아린','별빛중','중2',2012,'010-0000-1019','010-0000-2019','현장결제','','싹수학','mid'),
('임준서','별빛중','중2',2012,'010-0000-1020','010-0000-2020','결제선생','010-0000-2020','',''),
('오서윤','새봄중','중2',2012,'010-0000-1021','010-0000-2021','계좌이체','','','hi'),
('홍이안','새봄중','중3',2011,'010-0000-1022','010-0000-2022','결제선생','010-0000-2022','','mid'),
('임하린','새봄중','중3',2011,'010-0000-1023','010-0000-2023','현장결제','','','low'),
('황태오','새봄중','중3',2011,'010-0000-1024','010-0000-2024','결제선생','010-0000-2024','','mid'),
('장유나','새봄중','중3',2011,'010-0000-1025','010-0000-2025','현장결제','','','hi'),
('장로운','다산고','고1',2010,'010-0000-1026','010-0000-2026','현장결제','','','low'),
('서시은','청운고','고1',2010,'010-0000-1027','010-0000-2027','결제선생','010-0000-2027','싹수학','mid'),
('윤재이','청운고','고1',2010,'010-0000-1028','010-0000-2028','결제선생','010-0000-2028','',''),
('강미소','다산고','고1',2010,'010-0000-1029','010-0000-2029','결제선생','010-0000-2029','싹수학','hi'),
('송승현','다산고','고1',2010,'010-0000-1030','010-0000-2030','계좌이체','','','mid'),
('정예린','청운고','고2',2009,'010-0000-1031','010-0000-2031','결제선생','010-0000-2031','','low'),
('송동하','다산고','고2',2009,'010-0000-1032','010-0000-2032','결제선생','010-0000-2032','','mid'),
('황가온','다산고','고2',2009,'010-0000-1033','010-0000-2033','결제선생','010-0000-2033','싹수학','hi'),
('조정우','다산고','고2',2009,'010-0000-1034','010-0000-2034','결제선생','010-0000-2034','','low'),
('이보아','청운고','고2',2009,'010-0000-1035','010-0000-2035','결제선생','010-0000-2035','싹수학','mid'),
('최세아','다산고','고3',2008,'010-0000-1036','010-0000-2036','계좌이체','','싹수학',''),
('조도현','다산고','고3',2008,'010-0000-1037','010-0000-2037','결제선생','010-0000-2037','','hi'),
('오은솔','다산고','고3',2008,'010-0000-1038','010-0000-2038','결제선생','010-0000-2038','싹수학','mid'),
('황연우','다산고','고3',2008,'010-0000-1039','010-0000-2039','결제선생','010-0000-2039','','low');

  -- 선생님(더미 이름). 실제 이름은 앱에서 고치거나 새로 추가합니다.
  insert into public.teachers(name,title) values
    ('원장','원장님'),('실장','실장님'),('선생A','선생님'),('선생B','선생님'),('선생C','선생님'),('선생D','선생님')
    on conflict(name) do nothing;

  -- 시간표: 요일 묶음(월/수·화/목)마다 세로 칸(반)과 시간 줄을 만들고, 학생을 학년별로 칸에 앉힙니다.
  -- 화/목 3:00 줄의 첫 칸은 옆 반까지 합친 칸(span 2), 7:00 줄의 첫 칸은 위와 같음(〃)입니다.
  insert into public.classes(name,days,start_time,room,position) values
    ('월/수 Study Room','월/수','','Study Room',0),
    ('월/수 Room 2','월/수','','Room 2',1),
    ('월/수 Library','월/수','','Library',2),
    ('화/목 Study Room','화/목','','Study Room',0),
    ('화/목 Study Room 2','화/목','','Study Room',1),
    ('화/목 Library','화/목','','Library',2)
    on conflict(name) do nothing;
  insert into public.class_teachers(class_id,teacher_id)
  select c.id,t.id from (values
    ('월/수 Study Room','원장'),('월/수 Room 2','선생A'),('월/수 Library','실장'),('월/수 Library','선생B'),
    ('화/목 Study Room','원장'),('화/목 Study Room 2','선생C'),('화/목 Study Room 2','선생D'),('화/목 Library','선생C')
  ) as v(cname,tname) join public.classes c on c.name=v.cname join public.teachers t on t.name=v.tname
  on conflict do nothing;
  insert into public.tt_rows(days,position,label) values
    ('월/수',0,'3:30'),('월/수',1,'5:00'),('월/수',2,'7:00'),('화/목',0,'3:00'),('화/목',1,'5:00'),('화/목',2,'7:00');
  insert into public.tt_cells(row_id,class_id,span,same)
  select r.id,c.id,
         case when r.days='화/목' and r.label='3:00' and c.position=0 then 2 else 1 end,
         (r.days='화/목' and r.label='7:00' and c.position=0)
  from public.tt_rows r join public.classes c on c.days=r.days
  where not (r.days='화/목' and r.label='3:00' and c.position=1);

  -- 초3~4 → 월/수 3:30 Study Room, 초5~6 → 월/수 3:30 Room 2, 중1~2 → 월/수 5:00 Library,
  -- 중3 → 화/목 3:00(Study Room 합침 칸), 고1 → 화/목 5:00 Study Room 2, 고2~3 → 화/목 7:00 Library
  insert into public.enrollments(student_id,class_id,cell_id,tag)
  select s.id, cv.id, cl.id, ''
  from public.students s
  join (values ('초3','월/수','3:30',0),('초4','월/수','3:30',0),('초5','월/수','3:30',1),('초6','월/수','3:30',1),
               ('중1','월/수','5:00',2),('중2','월/수','5:00',2),('중3','화/목','3:00',0),('고1','화/목','5:00',1),
               ('고2','화/목','7:00',2),('고3','화/목','7:00',2)) as g(grade,days,label,pos) on g.grade=s.grade
  join public.tt_rows r on r.days=g.days and r.label=g.label
  join public.classes c0 on c0.days=g.days and c0.position=g.pos
  join public.tt_cells cl on cl.row_id=r.id and cl.class_id=c0.id
  join public.classes cv on cv.days=g.days and cv.position between g.pos and g.pos+cl.span-1
  on conflict do nothing;
  update public.students s set attend_days=(select r.days from public.enrollments e join public.tt_cells x on x.id=e.cell_id join public.tt_rows r on r.id=x.row_id where e.student_id=s.id limit 1)
    where exists (select 1 from public.enrollments e where e.student_id=s.id and e.cell_id is not null);

  -- 교재(더미)와 반별 일반 교재 배부
  insert into public.books(name,kind,source,type,level,grade,paper_count,has_pdf,price,memo) values
    ('초등 리딩 1','정규발행교재','','리딩','초등',3,6,false,11000,''),
    ('초등 리딩 2','정규발행교재','','리딩','초등',5,6,false,11000,''),
    ('내신 문법 워크북','정규발행교재','','문법','중등',1,14,true,12000,'종이·PDF 모두 보유'),
    ('내신 기출 모음','사이트교재','기출사이트','기출·예상','중등',2,8,false,9000,''),
    ('수능 기본 문법','정규발행교재','','문법','고등',1,5,true,15000,''),
    ('고등 변형문제','사이트교재','변형사이트','변형문제','고등',2,3,true,0,'PDF만 보유');
  insert into public.class_books(class_id,book_id)
  select c.id,b.id from (values
    ('월/수 Study Room','초등 리딩 1'),('월/수 Room 2','초등 리딩 2'),('월/수 Library','내신 문법 워크북'),
    ('월/수 Library','내신 기출 모음'),('화/목 Study Room','내신 기출 모음'),('화/목 Study Room 2','수능 기본 문법'),
    ('화/목 Library','수능 기본 문법'),('화/목 Library','고등 변형문제')
  ) as v(cname,bname) join public.classes c on c.name=v.cname join public.books b on b.name=v.bname
  on conflict do nothing;
  insert into public.handouts(student_id,book_id,context,done,done_at)
  select e.student_id,cb.book_id,'regular',(e.student_id % 2 = 0),case when e.student_id % 2 = 0 then now() end
  from public.enrollments e join public.class_books cb on cb.class_id=e.class_id
  on conflict do nothing;

  -- 시험 일정(더미 날짜)
  insert into public.exam_schedules(school,grade,academic_year,semester,exam_kind,start_date,end_date,english_date,range_text) values
    ('별빛중','중1',2026,2,'기말','2026-12-07','2026-12-09','2026-12-07','5·6과'),
    ('별빛중','중2',2026,2,'기말','2026-12-08','2026-12-10','2026-12-09','5·6과'),
    ('새봄중','중3',2026,2,'기말','2026-12-10','2026-12-14','2026-12-11',''),
    ('다산고','고1',2026,2,'기말','2026-12-14','2026-12-17','2026-12-15','')
    on conflict do nothing;
end if;
end $$;

-- 교육비 기본값은 schema.sql이 채웁니다. 청구 문구는 비어 있을 때만 채웁니다.
insert into public.message_templates(kind,body) values
  ('edu',E'안녕하세요. 싹영어학원입니다.\n@익월@ 교육비 청구서 보내드립니다.'),
  ('book',E'안녕하세요. 싹영어학원입니다.\n@익월@ 교재비 청구서 보내드립니다.')
  on conflict do nothing;
commit;

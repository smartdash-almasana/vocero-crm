import psycopg,concurrent.futures,threading,uuid,os
assert os.environ.get('VOCERO_TEST_ISOLATED')=='1', 'explicit disposable authorization required'
DSN="host=127.0.0.1 port=55487 user=postgres dbname=vocero_test_disposable client_encoding=UTF8"
org='fixture-'+uuid.uuid4().hex
with psycopg.connect(DSN) as c:
 assert c.execute("select current_database()").fetchone()[0]=="vocero_test_disposable"
 c.execute("insert into organization(id,name) values(%s,'Synthetic')",(org,))
 r=c.execute("insert into agenda_resource(organization_id,calendar_id,label) values(%s,'fixture-calendar','fixture') returning id",(org,)).fetchone()[0]
bar=threading.Barrier(2)
def insert(i):
 with psycopg.connect(DSN) as c:
  bar.wait()
  try:
   c.execute("insert into booking(id,organization_id,kind,scheduled_at,duration_minutes,resource_id) values(%s,%s,'session',%s,60,%s)",(org+'-'+str(i),org,"2031-01-01 10:"+("00" if i==0 else "30")+":00",r))
   c.commit();return "accepted"
  except (psycopg.errors.ExclusionViolation,psycopg.errors.DeadlockDetected): c.rollback();return "conflict"
with concurrent.futures.ThreadPoolExecutor(2) as pool: results=list(pool.map(insert,[0,1]))
assert sorted(results)==["accepted","conflict"],results
with psycopg.connect(DSN) as c:
 assert c.execute("select count(*) from booking where organization_id=%s",(org,)).fetchone()[0]==1
print("MULTIPROFESSIONAL_OVERLAP_CONCURRENCY_PASS",results)

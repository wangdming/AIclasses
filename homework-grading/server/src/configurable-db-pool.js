import pg from 'pg';

// The physical pool never exceeds 50. A separate admission limit can be
// lowered at runtime without touching pg-pool internals or active transactions.
export const DB_POOL_CAPACITY=50;

export function createConfigurableDbPool({connectionString,max=DB_POOL_CAPACITY,Pool=pg.Pool,waitMs=30000}={}){
  if(!Number.isInteger(max)||max<1||max>DB_POOL_CAPACITY)throw new RangeError('数据库连接池上限须为 1—50');
  if(!Number.isSafeInteger(waitMs)||waitMs<1||waitMs>2147483647)throw new RangeError('连接等待上限无效');
  const pool=new Pool({connectionString,max:DB_POOL_CAPACITY,connectionTimeoutMillis:waitMs});
  let limit=max,active=0,closed=false;
  const waiting=[];
  const dispatch=()=>{
    while(!closed&&active<limit&&waiting.length){
      const next=waiting.shift();clearTimeout(next.timer);active++;next.resolve();
    }
  };
  const acquireSlot=()=>{
    if(closed)return Promise.reject(new Error('数据库连接池已关闭'));
    if(active<limit){active++;return Promise.resolve();}
    return new Promise((resolve,reject)=>{
      const item={resolve,reject};
      item.timer=setTimeout(()=>{
        const i=waiting.indexOf(item);
        if(i<0)return;
        waiting.splice(i,1);
        reject(Object.assign(new Error('等待数据库连接超时，请稍后重试'),{status:503}));
      },waitMs);
      waiting.push(item);
    });
  };
  const releaseSlot=()=>{active--;dispatch();};
  return {
    get maxConnections(){return limit;},
    get activeCount(){return active;},
    get totalCount(){return pool.totalCount;},
    get idleCount(){return pool.idleCount;},
    get waitingCount(){return waiting.length+pool.waitingCount;},
    setMaxConnections(value){
      if(!Number.isInteger(value)||value<1||value>DB_POOL_CAPACITY)throw new RangeError('数据库连接池上限须为 1—50');
      limit=value;dispatch();
    },
    on(...args){pool.on(...args);return this;},
    async connect(){
      await acquireSlot();
      let client;
      try{client=await pool.connect();}
      catch(error){releaseSlot();throw error;}
      const originalRelease=client.release;
      let released=false;
      client.release=(...args)=>{
        if(released)return originalRelease.apply(client,args);
        released=true;
        try{return originalRelease.apply(client,args);}finally{releaseSlot();}
      };
      return client;
    },
    async query(...args){
      const client=await this.connect();
      try{return await client.query(...args);}finally{client.release();}
    },
    async end(){
      closed=true;
      for(const item of waiting.splice(0)){clearTimeout(item.timer);item.reject(new Error('数据库连接池已关闭'));}
      await pool.end();
    }
  };
}

const publicApiPrefix='/grading-api/api/v1';

export function workerRequestUrl(base,classPrefix,pathname){
  const origin=base.replace(/\/$/,'');
  if(pathname===publicApiPrefix||pathname.startsWith(publicApiPrefix+'/'))
    return origin+pathname.slice(publicApiPrefix.length);
  if(!pathname.startsWith('/')||pathname.startsWith('//'))throw new Error('工作进程 API 路径无效');
  return origin+classPrefix+pathname;
}

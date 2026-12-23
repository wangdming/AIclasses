const normalize=value=>String(value??'').replace(/\s+/g,'').trim();
const contentCharacters=value=>Array.from(String(value??'').replace(/[\p{P}\p{S}\s]/gu,''));

function distanceAtMost(left,right,limit){
  if(Math.abs(left.length-right.length)>limit)return limit+1;
  const infinity=limit+1;
  let previous=new Map([[0,0]]);
  for(let j=1;j<=Math.min(right.length,limit);j++)previous.set(j,j);
  for(let i=1;i<=left.length;i++){
    const current=new Map();
    if(i<=limit)current.set(0,i);
    for(let j=Math.max(1,i-limit);j<=Math.min(right.length,i+limit);j++){
      current.set(j,Math.min((current.get(j-1)??infinity)+1,
        (previous.get(j)??infinity)+1,
        (previous.get(j-1)??infinity)+(left[i-1]===right[j-1]?0:1)));
    }
    if([...current.values()].every(value=>value>limit))return infinity;
    previous=current;
  }
  return previous.get(right.length)??infinity;
}

export function validDraftPolish(original,polished,changeNotes){
  const before=normalize(original),after=normalize(polished);
  if(!before||!after||before===after||!Array.isArray(changeNotes))return false;
  const originalChars=contentCharacters(original),polishedChars=contentCharacters(polished);
  const minDistance=originalChars.length>=100?
    Math.min(18,Math.max(6,Math.ceil(originalChars.length*.025))):
    Math.min(3,Math.max(1,Math.ceil(originalChars.length*.03)));
  if(distanceAtMost(originalChars,polishedChars,minDistance-1)<minDistance)return false;
  const required=before.length>=100?2:1,changes=new Set();
  for(const item of changeNotes){
    const match=String(item??'').match(/^(.{2,80}?)\s*→\s*(.{2,80})$/);
    if(!match)continue;
    const source=normalize(match[1]),target=normalize(match[2]);
    if(source!==target&&before.includes(source)&&after.includes(target))changes.add(source+'→'+target);
  }
  return changes.size>=required;
}

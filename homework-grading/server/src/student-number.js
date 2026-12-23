// PostgreSQL NUMERIC is returned as a string so 40-digit school numbers stay exact in JSON.
export function rosterNumber(value){
  if(typeof value==='number'&&!Number.isSafeInteger(value))return null;
  const text=String(value??'').trim();
  return /^(0|[1-9][0-9]{0,39})$/.test(text)?text:null;
}

export function observedNumber(value){
  const text=String(value??'').normalize('NFKC').trim().replace(/\s+/g,'');
  return /^[0-9]{1,40}$/.test(text)?text.replace(/^0+(?=[0-9])/,''):text;
}

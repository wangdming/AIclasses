import {randomInt} from 'node:crypto';

export const passwordRuleMessage='密码须为 6—16 位，且包含数字、大写字母、小写字母和特殊符号';

const isSpecial=character=>{
  const code=character.codePointAt(0);
  return code>=33&&code<=47||code>=58&&code<=64||code>=91&&code<=96||code>=123&&code<=126;
};

export function validNewPassword(password){
  return typeof password==='string'&&password.length>=6&&password.length<=16&&
    /[0-9]/.test(password)&&/[A-Z]/.test(password)&&/[a-z]/.test(password)&&
    Array.from(password).some(isSpecial);
}

const passwordGroups=['ABCDEFGHJKLMNPQRSTUVWXYZ','abcdefghijkmnopqrstuvwxyz','23456789','!@#$%&*?'];
const passwordCharacters=passwordGroups.join('');
export function generateTemporaryPassword(random=randomInt){
  const pick=(characters)=>characters[random(characters.length)];
  const characters=passwordGroups.map(pick);
  while(characters.length<16)characters.push(pick(passwordCharacters));
  for(let index=characters.length-1;index>0;index--){
    const other=random(index+1);
    [characters[index],characters[other]]=[characters[other],characters[index]];
  }
  return characters.join('');
}

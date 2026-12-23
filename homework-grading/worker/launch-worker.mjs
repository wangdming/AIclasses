import fs from 'node:fs/promises';

const keyFile=process.env.OPENAI_API_KEY_FILE;
if(!keyFile)throw new Error('尚未配置 OPENAI_API_KEY_FILE');
const key=(await fs.readFile(keyFile,'utf8')).trim();
if(!key.startsWith('sk-'))throw new Error('OpenAI 项目密钥格式无效');
process.env.OPENAI_API_KEY=key;
await import('./worker.mjs');

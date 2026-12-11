// This adapter can only address Telegram's isolated test environment.
export function testBotAPI(token,transport=fetch){
 if(typeof token!=='string'||!token)throw Error('A separate test bot token is required');
 return async(method,body)=>{
  if(!['createInvoiceLink','getUpdates','answerPreCheckoutQuery','sendMessage'].includes(method))throw Error('Unsupported test method');
  const response=await transport(`https://api.telegram.org/bot${token}/test/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(35000)});
  const result=await response.json();if(!response.ok||!result.ok)throw Error('Test Bot API unavailable');return result.result;
 };
}

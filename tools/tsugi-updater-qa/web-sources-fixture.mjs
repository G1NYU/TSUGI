// Authored local HTTPS only. No upstream proxy, no user/provider content.
// Listener is bound to IPv4 loopback; the exact public-looking reserved host
// is mapped to loopback only on the disposable hosted VM, with one ephemeral
// child-WebView SPKI rather than a global certificate trust change.
import https from 'node:https';
import fs from 'node:fs';
import {deflateSync} from 'node:zlib';
import {X509Certificate,createHash} from 'node:crypto';
const [certPath,keyPath,log,ready]=process.argv.slice(2);
const cert=fs.readFileSync(certPath),key=fs.readFileSync(keyPath);
const spki=createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
const titles=[['amber','Authored Amber Atlas','Chapter 2 / 10','#db9d55'],['blue','Authored Blue Garden','Chapter 3 / 12','#4d91c2'],['copper','Authored Copper Story','Chapter 4 / 14','#b36a4c']];
const html=(title,body)=>'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><style>body{margin:0;padding:24px;background:#1a222e;color:#fff;font:17px sans-serif}main{max-width:900px;margin:auto}section{display:flex;flex-wrap:wrap;gap:14px}article{width:180px;padding:12px;background:#303948;border-radius:8px}article img{width:144px;height:176px;display:block}a{color:#fff;text-decoration:none}h2{font-size:16px}p{font-size:14px}</style></head><body><main>'+body+'</main><script>window.addEventListener("load",()=>fetch("/probe?bridge="+Number(typeof window.aiostreamsApp!=="undefined")+"&page="+encodeURIComponent(location.pathname),{cache:"no-store"}));</script></body></html>';
const shelf=html('Authored local library','<h1>Authored fixture library</h1><section>'+titles.map(([id,title,progress])=>'<article><a href="/title/'+id+'"><img alt="'+title+' cover" src="/cover/'+id+'.svg"><h2>'+title+'</h2></a><p>'+progress+'</p></article>').join('')+'</section>');
// Small authored static PNG, 240x320; duplicate URL occurrences remain distinct DOM slots.
const crc32=b=>{let c=-1;for(const byte of b){c^=byte;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^-1)>>>0;};
function chunk(name,data){const n=Buffer.from(name),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([n,data])));return Buffer.concat([len,n,data,crc]);}
const hdr=Buffer.alloc(13);hdr.writeUInt32BE(240,0);hdr.writeUInt32BE(320,4);hdr[8]=8;hdr[9]=2;
const rows=Buffer.alloc(320*(1+240*3));for(let y=0;y<320;y++){for(let x=0;x<240;x++){const i=y*(1+240*3)+1+x*3;rows[i]=(x+y)%256;rows[i+1]=80;rows[i+2]=180;}}
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
const chapter=html('Authored chapter','<h1>Chapter 1</h1><img alt="Authored page 1" src="/page/amber.png" width="240" height="320"><img alt="Authored repeated page 2" src="/page/amber.png" width="240" height="320">');
const server=https.createServer({cert,key},(req,res)=>{
 if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='fixture.example.com'||req.method!=='GET'){res.writeHead(400);res.end();return}
 const path=req.url;
 fs.appendFileSync(log,JSON.stringify({host:req.headers.host,remote:req.socket.remoteAddress,method:req.method,path})+'\n',{encoding:'utf8'});
 const headers={'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff'};
 if(path==='/page/amber.png'){res.writeHead(200,{...headers,'Content-Type':'image/png','Content-Length':png.length});res.end(png);return;}
 if(path==='/chapter/amber'||path==='/chapter/changed'){res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'});res.end(chapter);return;}
 if(path==='/chapter/redirect'){res.writeHead(302,{...headers,Location:'/chapter/changed'});res.end();return;}
 if(path==='/library'){res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'});res.end(shelf);return;}
 if(/^\/probe\?bridge=[01]&page=%2F(?:library|title%2F(?:amber|blue|copper)|chapter%2F(?:amber|redirect|changed))$/.test(path)){res.writeHead(204,headers);res.end();return;}
 for(const [id,title,progress,color] of titles){
   if(path==='/title/'+id){res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'});res.end(html(title,'<h1>'+title+'</h1><p>'+progress+'</p><a href="/chapter/amber">Chapter 1</a><p><a href="/chapter/redirect">Chapter 2</a></p><a href="/library">Return to authored library</a>'));return;}
   if(path==='/cover/'+id+'.svg'){res.writeHead(200,{...headers,'Content-Type':'image/svg+xml'});res.end('<svg xmlns="http://www.w3.org/2000/svg" width="144" height="176" viewBox="0 0 144 176"><rect width="144" height="176" fill="'+color+'"/><circle cx="72" cy="72" r="44" fill="#192331"/><path d="M25 126L72 94L119 126" fill="none" stroke="#fff" stroke-width="8"/></svg>');return;}
 }
 res.writeHead(404,headers);res.end();
});
server.on('error',e=>{console.error('Authored TLS listener failed: '+e.code);process.exit(2);});
server.listen({host:'127.0.0.1',port:443,exclusive:true},()=>{
 fs.writeFileSync(ready,JSON.stringify({host:'127.0.0.1',port:443,spki}),{encoding:'utf8',flag:'wx'});
 console.log('Authored TLS fixture ready');
});

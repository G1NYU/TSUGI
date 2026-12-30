package lab;
import okhttp3.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

public final class NestedMain {
    static final int V=2,OP=2;
    static final AtomicInteger dns=new AtomicInteger(),net=new AtomicInteger();
    static void req(boolean value){if(!value)throw new AssertionError();}
    static String body(OkHttpClient c,Request r)throws IOException{
        try(Response res=c.newCall(r).execute()){
            req(res.headers().size()==2&&res.header("Content-Type").equals(res.body().contentType().toString()));
            byte[] data=res.body().bytes();
            req(res.header("Content-Length").equals(Integer.toString(data.length)));
            if(r.url().encodedPath().equals("/redirect"))req(res.header("Content-Type").equals("text/html; charset=utf-8"));
            return new String(data,StandardCharsets.UTF_8);
        }
    }
    static String asyncBody(OkHttpClient c,Request r)throws Exception{
        Thread owner=Thread.currentThread();
        var completion=new java.util.concurrent.CompletableFuture<String>();
        Call call=c.newCall(r); // exact owner-thread Call creation, then async dispatcher.
        call.enqueue(new Callback(){
            public void onFailure(Call ignored,IOException error){completion.completeExceptionally(error);}
            public void onResponse(Call received,Response response){
                try(response){
                    if(received!=call||Thread.currentThread()==owner)throw new IOException("not actual async callback");
                    if(response.headers().size()!=2||!response.header("Content-Type").equals("application/json")||
                        !response.header("Content-Type").equals(response.body().contentType().toString()))throw new IOException("exact native MIME header");
                    byte[] data=response.body().bytes();
                    if(!response.header("Content-Length").equals(Integer.toString(data.length)))throw new IOException("exact native length header");
                    completion.complete(new String(data,StandardCharsets.UTF_8));
                }catch(Throwable e){completion.completeExceptionally(e);}
            }
        });
        return completion.get(5,java.util.concurrent.TimeUnit.SECONDS);
    }
    static void finalFrame(DataOutputStream out,long outer,long source,String value)throws IOException{
        byte[] b=value.getBytes(StandardCharsets.US_ASCII);
        out.writeInt(19+b.length);out.writeByte(V);out.writeByte(OP);out.writeLong(outer);out.writeLong(source);out.writeByte(1);out.write(b);out.flush();
    }
    static void malformed(DataOutputStream out,long outer,long source,String mode)throws IOException{
        long n=mode.equals("bad-seq")?2:1;
        String m="{\"version\":1,\"seq\":"+n+",\"source\":\""+source+"\",\"method\":\"GET\",\"url\":\"https://fixture.example.com/catalogue\",\"headers\":[],\"body_len\":0}";
        byte[] b=m.getBytes(StandardCharsets.UTF_8);
        out.writeInt(37+b.length);out.writeByte(V);out.writeByte(0x7f);out.writeLong(outer);out.writeLong(mode.equals("bad-source")?source+1:source);out.writeByte(4);
        out.writeByte(1);out.writeByte(mode.equals("bad-op")?3:OP);out.writeLong(n);out.writeInt(b.length);out.writeInt(0);out.write(b);out.flush();
    }
    public static void main(String[] args)throws Exception{
        var in=new DataInputStream(new BufferedInputStream(System.in));
        var out=new DataOutputStream(new BufferedOutputStream(System.out));
        int size=in.readInt();req(size>=18&&size<=64);
        req(in.readUnsignedByte()==V&&in.readUnsignedByte()==OP);long outer=in.readLong(),source=in.readLong();req(outer>0&&source==9007199254740995L);
        byte[] data=in.readNBytes(size-18);req(data.length==size-18);
        String command=new String(data,StandardCharsets.US_ASCII);
        req(command.startsWith("{\"mode\":\"")&&command.endsWith("\"}"));
        String mode=command.substring(9,command.length()-2);
        if(mode.equals("bad-source")||mode.equals("bad-op")||mode.equals("bad-seq")){
            malformed(out,outer,source,mode);Thread.sleep(10000);return;
        }
        if(mode.equals("no-read")){
            // Exact first callback, then deliberately refuse to read the pending pipe reply.
            malformed(out,outer,source,"no-read");Thread.sleep(10000);return;
        }
        NestedTransport.begin(in,out,outer,source,OP);
        try{
            var base=new OkHttpClient.Builder().dns(h->{dns.incrementAndGet();throw new UnknownHostException();})
                .socketFactory(NoSocket.INSTANCE).addNetworkInterceptor(c->{net.incrementAndGet();throw new IOException("unexpected network interceptor");}).build();
            var client=base.newBuilder().addInterceptor(c->c.proceed(c.request().newBuilder()
                .header("Accept","application/json").header("Accept-Language","en").header("X-Requested-With","XMLHttpRequest").build()))
                .addInterceptor(TerminalHook.TERMINAL).addInterceptor(TerminalHook.TERMINAL).build();
            TerminalHook.verify(client);
            Request request=new Request.Builder().url("https://fixture.example.com/catalogue?q=Fixture%20Second").build();
            if(mode.equals("cancel")){
                body(client,new Request.Builder().url("https://fixture.example.com/catalogue").build());
                throw new AssertionError("unexpected cancel success");
            }
            req(mode.equals("normal"));
            req(asyncBody(client,request).equals("{\"title\":\"Fixture\"}"));
            req(asyncBody(client,new Request.Builder().url("https://fixture.example.com/search").post(RequestBody.create("{\"q\":\"Fixture Second\"}".getBytes(StandardCharsets.UTF_8),MediaType.get("application/json"))).build()).equals("{\"filtered\":true}"));
            req(body(client,new Request.Builder().url("https://fixture.example.com/redirect").build()).equals("<p>Fixture redirect</p>"));
            try{body(client,request.newBuilder().header("Authorization","synthetic forbidden").build());throw new AssertionError();}catch(IOException expected){}
            try{body(client,request.newBuilder().url("https://127.0.0.1/catalogue").build());throw new AssertionError();}catch(IOException expected){}
            req(dns.get()==0&&net.get()==0&&NoSocket.attempts.get()==0);
            // No late/asynchronous callback may borrow this active operation.
            var rejected=new java.util.concurrent.atomic.AtomicBoolean();
            Thread foreign=new Thread(()->{
                try {body(client,request);} catch(IOException expected){rejected.set(true);}
            });
            foreign.start();foreign.join(1000);req(!foreign.isAlive()&&rejected.get());
            Call stale=client.newCall(request);
            NestedTransport.end();
            Call unbound=client.newCall(request); // created with no active scope
            // A new local scope exists deliberately, but the native parent still
            // owns only the old outer frame. Wrong stale binding would be refused.
            NestedTransport.begin(in,out,outer+1,source,OP);
            try {stale.execute();throw new AssertionError();}catch(IOException expected){}
            try {unbound.execute();throw new AssertionError();}catch(IOException expected){}
            NestedTransport.end();
            try {body(client,request);throw new AssertionError();}catch(IOException expected){}
            base.dispatcher().executorService().shutdown();
            req(base.dispatcher().executorService().awaitTermination(2,java.util.concurrent.TimeUnit.SECONDS));
            finalFrame(out,outer,source,"NESTED_ASYNC_NATIVE_MEDIA_HEADERS_OK");
        }finally{if(NestedTransport.isActive())NestedTransport.end();}
    }
}

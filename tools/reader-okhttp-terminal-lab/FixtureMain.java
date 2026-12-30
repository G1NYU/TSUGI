package lab;
import okhttp3.*;
import javax.net.SocketFactory;
import java.net.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

public final class FixtureMain {
    static final AtomicInteger sockets=new AtomicInteger(),dns=new AtomicInteger(),net=new AtomicInteger();
    static void require(boolean ok){if(!ok)throw new AssertionError();}
    static final SocketFactory NO_SOCKET=new SocketFactory(){
        Socket fail()throws IOException{sockets.incrementAndGet();throw new IOException("forbidden socket");}
        public Socket createSocket()throws IOException{return fail();}
        public Socket createSocket(String h,int p)throws IOException{return fail();}
        public Socket createSocket(String h,int p,InetAddress a,int b)throws IOException{return fail();}
        public Socket createSocket(InetAddress h,int p)throws IOException{return fail();}
        public Socket createSocket(InetAddress h,int p,InetAddress a,int b)throws IOException{return fail();}
    };
    public static void main(String[] args) throws Exception {
        var order=new ArrayList<String>();
        var direct=new OkHttpClient();
        TerminalHook.verify(direct);
        var base=direct.newBuilder().socketFactory(NO_SOCKET).dns(h->{dns.incrementAndGet();throw new UnknownHostException();})
            .addNetworkInterceptor(c->{net.incrementAndGet();throw new IOException("not expected");}).build();
        TerminalHook.verify(base);
        var child=base.newBuilder()
            .addInterceptor(c->{order.add("outer-in");var r=c.proceed(c.request().newBuilder().header("X-Fixture","first").build());order.add("outer-out");return r;})
            .addInterceptor(c->{order.add("inner-in");var r=c.proceed(c.request().newBuilder().header("X-Fixture","second").build());order.add("inner-out");return r;})
            .addInterceptor(TerminalHook.TERMINAL).addInterceptor(TerminalHook.TERMINAL).build();
        TerminalHook.verify(child);
        var req=new Request.Builder().url("https://fixture.example.com/catalogue").build();
        try(var res=child.newCall(req).execute()){
            require(res.body().string().equals("transformed")&&res.request().header("X-Fixture").equals("second"));
        }
        require(order.equals(List.of("outer-in","inner-in","inner-out","outer-out")));
        var child2=child.newBuilder().addInterceptor(c->c.proceed(c.request().newBuilder().post(RequestBody.create("{\"q\":\"authored\"}",MediaType.get("application/json"))).build())).build();
        TerminalHook.verify(child2);
        try(var res=child2.newCall(req).execute()){require(res.body().string().equals("transformed"));}
        try(var res=direct.newCall(req).execute()){require(res.body().string().equals("default"));}
        try {child.newCall(req.newBuilder().header("Authorization","synthetic-do-not-forward").build()).execute();throw new AssertionError();}catch(IOException expected){}
        try {child.newCall(req.newBuilder().url("https://example.com/forbidden").build()).execute();throw new AssertionError();}catch(IOException expected){}
        require(TerminalHook.callbacks.get()==5 && sockets.get()==0 && dns.get()==0 && net.get()==0);
        System.out.println("OKHTTP_TERMINAL_DIRECT_BUILD_NEWBUILDER_APP_ORDER_BODY_DENIAL_NO_SOCKET_OK");
    }
}

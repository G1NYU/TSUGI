package com.tsugi.fixture.broker;
import okhttp3.*;
import com.mediumdev.scancore.host.RpcServer;
import eu.kanade.tachiyomi.network.HostNetwork;
import kotlinx.serialization.json.*;
import java.io.IOException;
import java.net.UnknownHostException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.HexFormat;
/** Actual terminal callback demonstration; deliberately only authored GETs. */
public final class BrokerTerminal implements Interceptor {
    public static final BrokerTerminal INSTANCE=new BrokerTerminal();
    private static volatile RpcServer rpc;
    private BrokerTerminal(){}
    public static synchronized void bind(RpcServer server){
        if(server==null||rpc!=null)throw new IllegalStateException("one runtime owner only");
        HostNetwork.INSTANCE.setCookieJar(CookieJar.NO_COOKIES);
        HostNetwork.INSTANCE.setCacheDir(null);
        HostNetwork.INSTANCE.setDns(host->{throw new UnknownHostException("network belongs to parent");});
        HostNetwork.INSTANCE.setBrowserCheckSolver(null);
        HostNetwork.INSTANCE.setReaderBrowserCheck(null);
        rpc=server;
    }
    private static JsonPrimitive j(String v){return JsonElementKt.JsonPrimitive(v);}
    private static String text(JsonObject o,String key)throws IOException{JsonElement v=o.get(key);if(!(v instanceof JsonPrimitive p))throw new IOException("invalid broker result");return p.getContent();}
    @Override public Response intercept(Chain chain)throws IOException {
        Request req=chain.request();RpcServer parent=rpc;
        if(parent==null||chain.connection()!=null||chain.call().isCanceled()||!req.method().equals("GET")||req.body()!=null)throw new IOException("unsupported authored broker request");
        // No arbitrary URL accepted by the parent fixture; this local proof
        // only demonstrates terminal ordering and typed callback, not live transport.
        String url=req.url().toString();if(url.length()>2048)throw new IOException("URL cap");
        Map<String,JsonElement> metadata=new LinkedHashMap<>(), headers=new LinkedHashMap<>();
        metadata.put("method",j(req.method()));metadata.put("url",j(url));
        for(String name:new String[]{"X-Test-Source","X-Test-Network","X-Test-Chapter"}){
            String v=req.header(name);if(v!=null){if(v.length()>256||v.chars().anyMatch(x->x<32))throw new IOException("header cap");headers.put(name,j(v));}
        }
        if(req.header("Cookie")!=null||req.header("Authorization")!=null||req.header("Proxy-Authorization")!=null)throw new IOException("credentials forbidden");
        metadata.put("headers",new JsonObject(headers));
        JsonElement result=parent.ask("tsugi-authored-broker",new JsonObject(metadata),5000L);
        if(!(result instanceof JsonObject r)||r.getSize()!=3||chain.call().isCanceled())throw new IOException("broker response refused");
        int status=Integer.parseInt(text(r,"status"));String mime=text(r,"mime"), data=text(r,"bodyHex");
        if(status!=200||(!mime.equals("application/json")&&!mime.equals("image/png"))||data.length()>131072||data.length()%2!=0||!data.matches("[0-9a-f]*"))throw new IOException("broker response refused");
        byte[] body=HexFormat.of().parseHex(data);long now=System.currentTimeMillis();
        return new Response.Builder().request(req).protocol(Protocol.HTTP_1_1).code(status).message("Authored parent response").header("Content-Type",mime).header("Content-Length",String.valueOf(body.length)).header("Cache-Control","no-store").body(ResponseBody.create(body,MediaType.get(mime))).sentRequestAtMillis(now).receivedResponseAtMillis(now).build();
    }
}

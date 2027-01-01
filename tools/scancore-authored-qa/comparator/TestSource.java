package com.tsugi.fixture.scancore;

import eu.kanade.tachiyomi.source.online.HttpSource;
import eu.kanade.tachiyomi.source.model.*;
import kotlinx.serialization.json.*;
import okhttp3.*;
import java.io.UncheckedIOException;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** Original local authored fixture; uses actual SCANCORE API and no external content. */
public final class TestSource extends HttpSource {
    private final String base = System.getProperty("scancore.testext.base");
    private OkHttpClient own;
    public TestSource(){
        URI u=URI.create(base);
        if(!"https://authored.invalid".equals(base)||!"https".equals(u.getScheme())||!"authored.invalid".equals(u.getHost())||u.getPort()!=-1||u.getRawQuery()!=null||u.getRawUserInfo()!=null||!u.getPath().isEmpty())throw new IllegalArgumentException("exact authored no-egress origin");
    }
    @Override public String getName(){return "Test Source";}
    @Override public String getLang(){return "en";}
    @Override public String getBaseUrl(){return base;}
    @Override public boolean getSupportsLatest(){return true;}
    @Override public synchronized OkHttpClient getClient(){
        if(own==null)own=super.getClient().newBuilder().followRedirects(false).followSslRedirects(false).addInterceptor(chain->{
            String link=chain.request().url().toString();
            if(!link.startsWith(base+"/"))throw new IOException("only authored fixture origin");
            Response response=chain.proceed(chain.request().newBuilder().header("Accept","application/json, image/png").build());
            if("image/png".equals(response.header("Content-Type"))){
                if(!"stripped".equals(response.header("X-Test-Network-Response")))throw new IOException("network response transformation absent");
                return stripMarker(response,"tsugi-app\0proof");
            }
            return response;
        }).addNetworkInterceptor(chain->{
            if(chain.connection()!=null)throw new IOException("broker test must have no socket connection");
            Response response=chain.proceed(chain.request().newBuilder().header("Referer",base+"/fixture-network").build());
            if("image/png".equals(response.header("Content-Type")))return stripMarker(response,"tsugi-network\0proof").newBuilder().header("X-Test-Network-Response","stripped").build();
            return response;
        }).build();
        return own;
    }
    // Ancillary PNG tEXt marker removal exercises real response-body transformations
    // without generating non-image bytes or changing the underlying image pixels.
    private static Response stripMarker(Response r,String marker)throws IOException{
        byte[] data=r.body().bytes();byte[] expect=marker.getBytes(StandardCharsets.US_ASCII);int at=33;
        if(data.length<at+12+expect.length||data[at]!=0||data[at+1]!=0||data[at+2]!=0||(data[at+3]&255)!=expect.length||!Arrays.equals(Arrays.copyOfRange(data,at+4,at+8),new byte[]{'t','E','X','t'})||!Arrays.equals(Arrays.copyOfRange(data,at+8,at+8+expect.length),expect))throw new IOException("authored PNG response marker missing");
        byte[] result=new byte[data.length-12-expect.length];System.arraycopy(data,0,result,0,at);System.arraycopy(data,at+12+expect.length,result,at,data.length-at-12-expect.length);
        return r.newBuilder().header("Content-Length",String.valueOf(result.length)).body(ResponseBody.create(result,MediaType.get("image/png"))).build();
    }
    private Request get(String path){if(!path.startsWith("/")||path.startsWith("//"))throw new IllegalArgumentException("fixture route");return new Request.Builder().url(base+path).get().build();}
    private JsonObject obj(Response r){try{return (JsonObject)Json.Default.parseToJsonElement(r.body().string());}catch(IOException e){throw new UncheckedIOException(e);}}
    private static String text(JsonObject o,String key){JsonElement v=o.get(key);return v==null?null:((JsonPrimitive)v).getContent();}
    private MangasPage rows(Response r){JsonObject o=obj(r);List<SManga> rows=new ArrayList<>();for(JsonElement item:(JsonArray)o.get("items")){JsonObject x=(JsonObject)item;SManga m=SManga.Companion.create();m.setUrl(text(x,"url"));m.setTitle(text(x,"title"));m.setThumbnail_url(text(x,"cover"));rows.add(m);}return new MangasPage(rows,"true".equals(text(o,"next")));}
    @Override protected Request popularMangaRequest(int page){return get("/popular?page="+page);}
    @Override protected MangasPage popularMangaParse(Response r){return rows(r);}
    @Override protected Request latestUpdatesRequest(int page){return get("/popular?page="+page);}
    @Override protected MangasPage latestUpdatesParse(Response r){return rows(r);}
    @Override protected Request searchMangaRequest(int page,String query,FilterList filters){if(!"one".equals(query))throw new IllegalArgumentException("authored query");return get("/search?q=one");}
    @Override protected MangasPage searchMangaParse(Response r){return rows(r);}
    @Override public Request mangaDetailsRequest(SManga m){return get(m.getUrl());}
    @Override protected SManga mangaDetailsParse(Response r){JsonObject o=obj(r);SManga m=SManga.Companion.create();m.setTitle(text(o,"title"));m.setAuthor(text(o,"author"));m.setDescription(text(o,"description"));m.setGenre("Adventure");m.setStatus(SManga.ONGOING);return m;}
    @Override protected Request chapterListRequest(SManga m){return get(m.getUrl()+"/chapters");}
    @Override protected List<SChapter> chapterListParse(Response r){JsonObject o=obj(r);List<SChapter> rows=new ArrayList<>();for(JsonElement item:(JsonArray)o.get("chapters")){JsonObject x=(JsonObject)item;SChapter c=SChapter.Companion.create();c.setUrl(text(x,"url"));c.setName(text(x,"name"));c.setChapter_number(Float.parseFloat(text(x,"number")));rows.add(c);}return rows;}
    @Override protected Request pageListRequest(SChapter c){if(!"Chapter 2".equals(c.getName()))throw new IllegalArgumentException("exact chapter context");return get(c.getUrl()+"/pages").newBuilder().header("Origin",base).build();}
    @Override protected List<Page> pageListParse(Response r){JsonObject o=obj(r);List<Page> rows=new ArrayList<>();for(JsonElement item:(JsonArray)o.get("pages")){JsonObject x=(JsonObject)item;String image=text(x,"image");rows.add(new Page(rows.size(),text(x,"page"),image==null?null:base+image,(android.net.Uri)null));}return rows;}
    @Override protected Request imageUrlRequest(Page p){if(!"/page/1".equals(p.getUrl()))throw new IllegalArgumentException("only authored middle resolver");return get(p.getUrl());}
    @Override protected String imageUrlParse(Response r){return base+text(obj(r),"image");}
    @Override protected Request imageRequest(Page p){if(p.getUrl()==null||!p.getUrl().matches("/page/[012]"))throw new IllegalArgumentException("full ordered Page descriptor missing");return super.imageRequest(p);}
}

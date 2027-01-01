// QA only: authored original metadata and three original image slots. Never live HTTP.
import okhttp3.*;
import org.json.*;
import org.koitharu.kotatsu.parsers.core.ParsersBundleImpl;
import org.tsugi.reader.redo.host.*;
import java.util.*;
import java.io.*;

public final class DetachedOfflineSessionMain {
  static final String MANGA="10000000-0000-4000-8000-000000000001";
  static final String CHAPTER="20000000-0000-4000-8000-000000000001";
  static final String COVER="30000000-0000-4000-8000-000000000001";
  static final byte[][] PNG=Arrays.stream(new String[]{
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAGklEQVR4nGNQyZxFEmIY1TCqYVTDqAbaagAA7RG6kB0+jVQAAAAASUVORK5CYII=",
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAGklEQVR4nGOYbZpIEmIY1TCqYVTDqAbaagAAay3JkCk3eWMAAAAASUVORK5CYII=",
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAGklEQVR4nGNochMhCTGMahjVMKphVANtNQAAzgJKEOKKgSgAAAAASUVORK5CYII="
  }).map(Base64.getDecoder()::decode).toArray(byte[][]::new);
  static JSONObject manga(){
    return new JSONObject().put("id",MANGA).put("type","manga").put("attributes",new JSONObject()
      .put("title",new JSONObject().put("en","Original fixture")).put("altTitles",new JSONArray()).put("description",new JSONObject().put("en","Original description"))
      .put("tags",new JSONArray()).put("status","completed").put("contentRating","safe"))
      .put("relationships",new JSONArray().put(new JSONObject().put("type","cover_art").put("id",COVER).put("attributes",new JSONObject().put("fileName","original-cover.jpg"))));
  }
  static ResponseBody json(JSONObject v){return ResponseBody.create(v.toString(),MediaType.get("application/json"));}
  static ResponseBody image(int i){return ResponseBody.create(PNG[i],MediaType.get("image/png"));}
  static Response fixture(Interceptor.Chain chain) throws IOException {
    Request request=chain.request();HttpUrl url=request.url();String host=url.host(),path=url.encodedPath();
    if(!url.isHttps()||!request.method().equals("GET"))throw new IOException("Unexpected fixture request");
    ResponseBody body;
    if(host.equals("api.mangadex.org")&&path.equals("/manga")&&"0".equals(url.queryParameter("offset")))
      body=json(new JSONObject().put("data",new JSONArray().put(manga())));
    else if(host.equals("api.mangadex.org")&&path.equals("/manga/"+MANGA))body=json(new JSONObject().put("data",manga()));
    else if(host.equals("api.mangadex.org")&&path.equals("/manga/"+MANGA+"/feed"))
      body=json(new JSONObject().put("result","ok").put("total",1).put("data",new JSONArray().put(new JSONObject().put("id",CHAPTER)
        .put("attributes",new JSONObject().put("title","Original chapter").put("chapter","1").put("volume","1").put("translatedLanguage","en")
          .put("externalUrl",JSONObject.NULL).put("publishAt","2026-01-01T00:00:00+00:00")).put("relationships",new JSONArray()))));
    else if(host.equals("api.mangadex.org")&&path.equals("/at-home/server/"+CHAPTER))
      body=json(new JSONObject().put("baseUrl","https://fixture.invalid").put("chapter",new JSONObject().put("hash","original-fixture")
        .put("data",new JSONArray(List.of("first.png","middle.png","last.png"))).put("dataSaver",new JSONArray(List.of("first.png","middle.png","last.png")))));
    else if(host.equals("uploads.mangadex.org")&&path.equals("/covers/"+MANGA+"/original-cover.jpg.256.jpg"))body=image(2);
    else if(host.equals("fixture.invalid")&&path.equals("/data/original-fixture/first.png"))body=image(0);
    else if(host.equals("fixture.invalid")&&path.equals("/data/original-fixture/middle.png"))body=image(1);
    else if(host.equals("fixture.invalid")&&path.equals("/data/original-fixture/last.png"))body=image(2);
    else throw new IOException("Unexpected fixture route; no live transport");
    return new Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("Original fixture").body(body).build();
  }
  public static void main(String[] args) throws Exception {
    if(args.length!=0||System.in.read()!=1)System.exit(2);
    OkHttpClient client=new OkHttpClient.Builder().dns(host->{throw new java.net.UnknownHostException("No DNS");})
      .addInterceptor(DetachedOfflineSessionMain::fixture).build();
    DesktopLoaderContext context=new DesktopLoaderContext(ParsersBundleImpl.INSTANCE,client,List.of(Locale.ENGLISH));
    RedoSourceSession session=RedoSourceSession.Companion.open(context,"MANGADEX",Set.of("MANGADEX"));
    new RedoSessionProtocol(session).serve(System.in,System.out);
  }
}

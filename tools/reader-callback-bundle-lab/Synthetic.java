
package tsugi.bench;
import eu.kanade.tachiyomi.source.online.HttpSource;
import eu.kanade.tachiyomi.source.ConfigurableSource;
import eu.kanade.tachiyomi.source.ConfigurableSourceKt;
import android.content.SharedPreferences;
import androidx.preference.PreferenceScreen;
import androidx.preference.SwitchPreferenceCompat;
import androidx.preference.ListPreference;
import eu.kanade.tachiyomi.source.model.*;
import kotlin.coroutines.Continuation;
import java.lang.reflect.*;
import java.util.*;
public final class Synthetic extends HttpSource implements ConfigurableSource {
  private final boolean other;
  public Synthetic(boolean other){this.other=other;}
  public long getId(){ return other ? -922337203685477000L : 922337203685477000L; }
  public String getName(){ return other ? "TSUGI Synthetic Other" : "TSUGI Synthetic"; }
  public String getLang(){ return other ? "fr" : "en"; }
  public boolean getSupportsLatest(){ return true; }
  public String getBaseUrl(){ return "https://fixture.invalid"; }
  private static final String[] PNG={
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR4nGN4VpGHFTGMSqAjAEcXrIHR/DbKAAAAAElFTkSuQmCC",
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR4nGMI2NeEFTGMSqAjANeFlgF+eBrhAAAAAElFTkSuQmCC",
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR4nGNIqXiGFTGMSqAjALaqqMFxll6RAAAAAElFTkSuQmCC",
    "iVBORw0KGgoAAAANSUhEUgAAAAwAAAASCAIAAADgy6hbAAAAFUlEQVR4nGPYUvGBIGIYVTSqiN6KAJ3Kx7ApKHCtAAAAAElFTkSuQmCC"
  };
  private final okhttp3.OkHttpClient fixtureClient=new okhttp3.OkHttpClient.Builder().addInterceptor(chain->{
    okhttp3.Request r=chain.request();
    if(r.url().toString().equals("https://fixture.example.com/catalogue")&&r.method().equals("GET"))return chain.proceed(r);
    if(!r.url().host().equals("fixture.invalid")||!r.method().equals("GET"))throw new java.io.IOException("fixture request refused");
    String path=r.url().encodedPath();
    int index=path.equals("/synthetic0.png")?0:path.equals("/synthetic1.png")?1:path.equals("/synthetic2.png")?2:path.equals("/cover.png")?3:-1;
    if(index<0)throw new java.io.IOException("fixture image refused");
    byte[] bytes=Base64.getDecoder().decode(PNG[index]);
    return new okhttp3.Response.Builder().request(r).protocol(okhttp3.Protocol.HTTP_1_1).code(200).message("Fixture")
      .header("Content-Type","image/png").body(okhttp3.ResponseBody.create(bytes,okhttp3.MediaType.get("image/png"))).build();
  }).build();
  public okhttp3.OkHttpClient getClient(){return fixtureClient;}
  public String getMangaUrl(SManga m){ return getBaseUrl()+m.getUrl(); }
  public String getChapterUrl(SChapter c){ return getBaseUrl()+c.getUrl(); }
  public SharedPreferences getSourcePreferences(){return ConfigurableSourceKt.sourcePreferences("source_"+getId());}
  public void setupPreferenceScreen(PreferenceScreen screen){
    SwitchPreferenceCompat enabled=new SwitchPreferenceCompat(screen.getContext());
    enabled.setKey("fixture_switch");enabled.setTitle("Fixture switch");enabled.setDefaultValue(false);
    screen.addPreference(enabled);
    ListPreference layout=new ListPreference(screen.getContext());
    layout.setKey("fixture_layout");layout.setTitle("Fixture layout");
    layout.setEntries(new CharSequence[]{"Compact","Comfortable"});
    layout.setEntryValues(new CharSequence[]{"compact","comfortable"});
    layout.setDefaultValue("compact");
    screen.addPreference(layout);
  }
  static final class Category extends Filter.Select<String> {
    Category(){super("Fixture category",new String[]{"All","Second"},0);}
  }
  public FilterList getFilterList(){return new FilterList(new Category());}
  public Object getPopularManga(int page,Continuation c){try{
    // One exact authored callback through the original source's application
    // interceptor and the pinned terminal. No result if native reply is absent.
    try(okhttp3.Response r=fixtureClient.newCall(new okhttp3.Request.Builder().url("https://fixture.example.com/catalogue").build()).execute()){
      if(r.code()!=200||!"application/json".equals(r.header("Content-Type"))||!"{\"authored\":true}".equals(r.body().string()))
        throw new java.io.IOException("authored native callback refused");
    }
    return make("MangasPage",List.of(manga(page==2)),page==1);
  }catch(Exception e){throw new RuntimeException(e);}}
  public Object getLatestUpdates(int page,Continuation c){return getPopularManga(page,c);}
  public Object getSearchManga(int page,String query,FilterList filters,Continuation c){
    try{
      boolean selected=((Category)filters.get(0)).getState()==1;
      if(selected)return make("MangasPage",page==1?List.of(manga(true)):List.of(),false);
      return getPopularManga(page,c);
    }catch(Exception e){throw new RuntimeException(e);}
  }
  public Object getMangaUpdate(SManga m,List chapters,boolean details,boolean getChapters,Continuation c){try{
    boolean second=m.getUrl().equals("/fixture/title2");
    if(!details||!getChapters||(!second&&!m.getUrl().equals("/fixture/title")))throw new IllegalArgumentException("fixture manga");
    return make("SMangaUpdate",manga(second),List.of(chapter(second)));
  }catch(Exception e){throw new RuntimeException(e);}}
  public Object getPageList(SChapter c,Continuation cont){try{
    if(!(c.getUrl().equals("/fixture/chapter")||c.getUrl().equals("/fixture/chapter2"))||!"TSUGI Lab".equals(c.getScanlator())||c.getDate_upload()==0)throw new IllegalArgumentException("fixture chapter metadata");
    return List.of(make("Page",0,"/fixture/page0",getBaseUrl()+"/synthetic0.png",null),
      make("Page",1,"/fixture/page1",getBaseUrl()+"/synthetic1.png",null),
      make("Page",2,"/fixture/page2",getBaseUrl()+"/synthetic2.png",null));
  }catch(Exception e){throw new RuntimeException(e);}}
  static Object model(String name) throws Exception {
    Class<?> c=Class.forName("eu.kanade.tachiyomi.source.model."+name);
    Object companion=c.getField("Companion").get(null);
    return companion.getClass().getMethod("create").invoke(companion);
  }
  static void set(Object o,String n,Class<?> t,Object v)throws Exception{o.getClass().getMethod(n,t).invoke(o,v);}
  Object manga(boolean second)throws Exception { Object o=model("SManga");set(o,"setUrl",String.class,second?"/fixture/title2":"/fixture/title");set(o,"setTitle",String.class,getName()+" Title"+(second?" 2":""));set(o,"setDescription",String.class,"Inert benchmark");set(o,"setThumbnail_url",String.class,getBaseUrl()+"/cover.png");return o; }
  static Object chapter(boolean second)throws Exception { Object o=model("SChapter");set(o,"setUrl",String.class,second?"/fixture/chapter2":"/fixture/chapter");set(o,"setName",String.class,second?"Chapter 2":"Chapter 1");set(o,"setChapter_number",float.class,second?2f:1f);set(o,"setDate_upload",long.class,second?1735776000000L:1735689600000L);set(o,"setScanlator",String.class,"TSUGI Lab");return o; }
  static Object make(String n,Object... args)throws Exception {
    Class<?> c=Class.forName("eu.kanade.tachiyomi.source.model."+n);
    for(Constructor<?> x:c.getConstructors()) if(x.getParameterCount()==args.length)try{return x.newInstance(args);}catch(IllegalArgumentException e){}
    if(n.equals("Page")&&args.length==4)return make(n,args[0],args[1],args[2]);
    throw new IllegalStateException("constructor "+n+" argc "+args.length);
  }
}

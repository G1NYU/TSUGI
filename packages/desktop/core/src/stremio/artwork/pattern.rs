//! User-configured poster templates. The remote URL (including credentials)
//! stays in the encrypted native profile and is never returned to the WebView.
use super::super::{encode,MAX_URL};
use url::{Host,Url};

const FIELDS:[&str;8]=["type","id","imdb_id","tmdb_id","mal_id","kitsu_id","anilist_id","shape"];
const EXAMPLE:[&str;8]=["movie","tt1234567","tt1234567","123","12","34","56","poster"];

#[derive(Clone)]
pub(in crate::stremio) struct Pattern{raw:String,origin:Url}

fn numeric(value:&str)->bool{
    !value.is_empty()&&value.len()<=10&&!value.starts_with('0')&&value.bytes().all(|b|b.is_ascii_digit())
}
fn imdb(value:&str)->bool{
    value.strip_prefix("tt").is_some_and(|id|!id.is_empty()&&id.len()<=12&&id.bytes().all(|b|b.is_ascii_digit()))
}
fn primary(value:&str,media_type:&str)->bool{
    if imdb(value){return true;}
    if let Some(id)=value.strip_prefix("tmdb:"){
        if let Some(id)=id.strip_prefix("movie:"){return media_type=="movie"&&numeric(id);}
        if let Some(id)=id.strip_prefix("tv:"){return media_type=="series"&&numeric(id);}
        return numeric(id);
    }
    ["mal:","kitsu:","anilist:"].iter().any(|prefix|value.strip_prefix(*prefix).is_some_and(numeric))
}
fn identity_parts(parts:&[&str])->bool{
    parts.len()==7&&matches!(parts[0],"movie"|"series")&&
        (parts[1]=="-"||primary(parts[1],parts[0]))&&
        (parts[2]=="-"||imdb(parts[2]))&&
        parts[3..].iter().all(|part|*part=="-"||numeric(part))&&
        parts[1..].iter().any(|part|*part!="-")
}
fn token_valid(token:&str)->bool{token.len()==32&&token.bytes().all(|b|b.is_ascii_hexdigit())}
pub fn valid_request(request:&str)->bool{
    if request.len()>256{return false;}
    let parts:Vec<_>=request.split('/').collect();
    token_valid(parts[0])&&(parts.len()==1||identity_parts(&parts[1..]))
}

fn public_https(url:&Url)->bool{
    let Some(Host::Domain(host))=url.host()else{return false;};
    url.scheme()=="https"&&host.contains('.')&&!host.ends_with(".")&&
        !host.ends_with(".local")&&!host.ends_with(".localhost")&&
        url.username().is_empty()&&url.password().is_none()&&url.fragment().is_none()
}
fn substitute(raw:&str,values:&[&str;8])->Option<String>{
    let mut rest=raw;
    let mut output=String::with_capacity(raw.len());
    let mut title=false;
    while let Some(index)=rest.find('{'){
        let (prefix,token)=rest.split_at(index);
        if prefix.contains('}'){return None;}
        output.push_str(prefix);
        let end=token.find('}')?;
        let key=&token[1..end];
        let (key,optional)=key.strip_suffix('?').map_or((key,false),|name|(name,true));
        let field=FIELDS.iter().position(|name|*name==key)?;
        if (1..=6).contains(&field){title=true;}
        let value=values[field];
        if value=="-"{if !optional{return None;}}else{output.push_str(&encode(value));}
        rest=&token[end+1..];
    }
    if !title||rest.contains('}'){return None;}
    output.push_str(rest);
    (output.len()<=MAX_URL).then_some(output)
}
impl Pattern{
    pub(in crate::stremio) fn parse(input:&str)->Option<Self>{
        let raw=input.trim();
        if raw.len()>MAX_URL||raw.chars().any(|c|c.is_control()||c.is_whitespace())||raw.contains('\\'){return None;}
        // Placeholders may substitute only path/query values, never an origin.
        let authority=raw.strip_prefix("https://")?.split(['/', '?', '#']).next()?;
        if authority.contains(['{','}']){return None;}
        let example=Url::parse(&substitute(raw,&EXAMPLE)?).ok()?;
        if !public_https(&example){return None;}
        let origin=Url::parse(&example.origin().ascii_serialization()).ok()?;
        Some(Self{raw:raw.to_owned(),origin})
    }
    pub(in crate::stremio) fn saved(&self)->String{self.raw.clone()}
    pub(super) fn same(&self,other:&Self)->bool{self.raw==other.raw}
    pub(super) fn resolve(&self,parts:&[&str])->Option<(Url,Url)>{
        if !identity_parts(parts){return None;}
        let values=[parts[0],parts[1],parts[2],parts[3],parts[4],parts[5],parts[6],"poster"];
        let mut url=Url::parse(&substitute(&self.raw,&values)?).ok()?;
        if !public_https(&url)||url.origin()!=self.origin.origin(){return None;}
        // Omit empty optional identity fields emitted by provider configurators,
        // preserving all other user-supplied configuration values.
        let pairs:Vec<_>=url.query_pairs().map(|(key,value)|(key.into_owned(),value.into_owned())).collect();
        let omit=|key:&str,value:&str|value.is_empty()&&matches!(key,"id"|"stremio_id"|"imdb_id"|"tmdb_id"|"mal_id"|"kitsu_id"|"anilist_id");
        if pairs.iter().any(|(k,v)|omit(k,v)){
            url.set_query(None);
            let kept:Vec<_>=pairs.iter().filter(|(k,v)|!omit(k,v)).collect();
            if !kept.is_empty(){url.query_pairs_mut().extend_pairs(kept.into_iter().map(|(k,v)|(k,v)));}
        }
        Some((url,self.origin.clone()))
    }
    pub(super) fn allows_redirect(&self,url:&Url)->bool{public_https(url)&&url.origin()==self.origin.origin()}
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn configured_templates_accept_personal_keys_and_resolve_only_title_ids(){
        let raw="https://postersplus.cc/poster?tmdb_id={tmdb_id?}&imdb_id={imdb_id?}&stremio_id={id}&type={type}&shape={shape}&tmdb_key=fixture-private&access_key=fixture-key";
        let pattern=Pattern::parse(raw).unwrap();
        let (url,_)=pattern.resolve(&["movie","tt1234567","tt1234567","-","-","-","-"]).unwrap();
        assert_eq!(url.query_pairs().find(|(k,_)|k=="tmdb_key").unwrap().1,"fixture-private");
        assert!(!url.query_pairs().any(|(k,_)|k=="tmdb_id"));
        assert!(url.as_str().contains("imdb_id=tt1234567"));
        let pattern=Pattern::parse("https://btttr.cc/poster/imdb/poster-default/{imdb_id}.jpg?lang=fr").unwrap();
        assert!(pattern.resolve(&["series","tt1234567","tt1234567","-","-","-","-"]).unwrap().0.path().ends_with("/tt1234567.jpg"));
        assert!(pattern.resolve(&["series","mal:12","-","-","12","-","-"]).is_none());
        for invalid in ["https://{id}.example/poster","https://127.0.0.1/poster/{id}","https://a.local/poster/{id}","http://a.example/poster/{id}","https://a:b@a.example/poster/{id}","https://a.example/poster/{url}","https://a.example/poster/{shape}","https://a.example/poster/{id}#x"]{
            assert!(Pattern::parse(invalid).is_none());
        }
        assert!(!pattern.allows_redirect(&Url::parse("https://other.example/poster/tt123.jpg").unwrap()));
        assert!(!valid_request("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/movie/../tt12/-/-/-/-"));
        assert!(valid_request("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/movie/tt1234567/tt1234567/-/-/-/-"));
    }
}

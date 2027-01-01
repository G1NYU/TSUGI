//! Exact test-only Pepper&Carrot native factory witness. No production mint.
use super::*;

pub(crate) const SOURCE:i64=279282683217001983;
pub(crate) const PACKAGE:&str="eu.kanade.tachiyomi.extension.all.peppercarrot";
pub(crate) const JAR_SHA:&str="2167649fd5fbbf6e881ab3504051bfccba940e13ab63332a410555f70fe572f4";
pub(crate) const SIGNER:&str="9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2";
pub(crate) const RUNTIME:&str="3c6622b028db43029da936639a1c7d76d1532ea88e0c227b66b04d5b53d0cef5";
pub(crate) const BASE:&str="https://www.peppercarrot.com";
pub(crate) const REPO:&str="https://github.com/keiyoushi/extensions/raw/repo/index.pb";
pub(crate) const ENTRY:&str="keiyoushi.source.Generated";
pub(crate) const JAR_SIZE:u64=194896;
pub(crate) struct PepperAuthority{binding:ActorBinding,verified_live:bool}
impl PepperAuthority{
    pub(crate) fn binding(&self)->&ActorBinding{&self.binding}
    pub(crate) fn verified_live(&self)->bool{self.verified_live}
    pub(crate) fn closed_fixture()->Self{Self{binding:ActorBinding{source:SOURCE,package_sha256:digest(JAR_SHA).unwrap(),generation:1},verified_live:false}}
}
/// Caller must be the test-only held native launcher descendant and retain
/// exact live Job/runtime/source. No renderer DTO or production grant mint.
pub(super) fn mint_verified(bundle:&HeldBundle,registry:&RegistryExpected,observed:&ObservedFactory)->Result<PepperAuthority>{
    if bundle.manifest_sha!=digest(RUNTIME)?||registry.repo!=REPO||registry.package!=PACKAGE||registry.signer!=digest(SIGNER)?
        ||registry.jar_sha!=digest(JAR_SHA)?||registry.jar_size!=JAR_SIZE||registry.version!="1.6.2"||registry.code!=106002
        ||registry.entrypoint!=ENTRY||registry.source!=SOURCE||registry.sources.len()!=1
        ||registry.sources.get(&SOURCE.to_string())!=Some(&("all".to_owned(),BASE.to_owned())){return Err(INVALID)}
    let admission=verify_observation(bundle,registry,observed)?;
    if !admission.matches(&observed.binding,"all"){return Err(INVALID)}
    Ok(PepperAuthority{binding:observed.binding.clone(),verified_live:true})
}

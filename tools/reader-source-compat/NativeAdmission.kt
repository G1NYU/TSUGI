// Native-only source admission for the source-owned compatibility host.
// No extension classloader or runtime initialization before this frame and signed JAR preflight.
package mango.host

import java.io.DataInputStream
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.LinkOption
import java.security.MessageDigest
import java.util.jar.JarFile
import java.util.zip.ZipFile
import java.util.Locale
import java.io.ByteArrayInputStream
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilderFactory
import org.w3c.dom.Element
import kotlinx.serialization.json.*

internal data class NativeAdmission(
    val sequence: Long,
    val pkg: String,
    val versionCode: Int,
    val versionName: String,
    val signerSha256: String,
    val entrypoint: String,
    val sourceIds: Set<Long>,
    val requestedSource: Long?,
    val launchGeneration: String,
)
private val canonicalClass = Regex("[A-Za-z_$][A-Za-z0-9_$]*(\\.[A-Za-z_$][A-Za-z0-9_$]*)+")
private val canonicalPackage = Regex("eu\\.kanade\\.tachiyomi\\.extension\\.[a-z0-9_]+\\.[a-z0-9_]+")
private val lowercaseSha = Regex("[0-9a-f]{64}")
internal fun readNativeAdmission(input: DataInputStream): NativeAdmission {
    val n = input.readInt()
    check(n in 19..65536 && input.readUnsignedByte() == 2 && input.readUnsignedByte() == 1)
    val seq = input.readLong()
    check(seq > 0 && input.readLong() == 0L)
    val raw = input.readNBytes(n - 18)
    check(raw.size == n - 18)
    val obj = Json.parseToJsonElement(raw.decodeToString(throwOnInvalidSequence=true)).jsonObject
    check(obj.keys == setOf("package","versionCode","versionName","signerSha256","entrypoint","sourceIds","requestedSource","launchGeneration"))
    fun s(k: String, cap: Int): String {
        val p = obj.getValue(k).jsonPrimitive
        check(p.isString)
        return p.content.also { check(it.isNotEmpty() && it.length <= cap && it.none(Char::isISOControl)) }
    }
    fun sourceId(v: JsonElement): Long {
        val p=v.jsonPrimitive
        check(p.isString)
        val id=p.content.toLong()
        check(id!=0L && id.toString()==p.content)
        return id
    }
    val pkg=s("package",256).also{check(canonicalPackage.matches(it))}
    val code=obj.getValue("versionCode").jsonPrimitive
    val ver=code.intOrNull ?: error("version")
    check(!code.isString && ver>0 && code.content==ver.toString())
    val version=s("versionName",128)
    val signer=s("signerSha256",64).also{check(lowercaseSha.matches(it))}
    val clazz=s("entrypoint",256).also{check(canonicalClass.matches(it))}
    val ids=obj.getValue("sourceIds").jsonArray
    check(ids.size in 1..128)
    val sources=ids.map(::sourceId).toSet()
    check(sources.size==ids.size)
    val selected=obj.getValue("requestedSource").let{if(it==JsonNull)null else sourceId(it)}
    check(selected==null || selected in sources)
    val generation=s("launchGeneration",32).also{check(Regex("[0-9a-f]{32}").matches(it))}
    return NativeAdmission(seq,pkg,ver,version,signer,clazz,sources,selected,generation)
}
private fun hexDigest(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString(""){"%02x".format(it)}
private fun safeJarPath(n: String): Boolean {
    if(n.length>512||n.startsWith("/")||n.contains('\\')||n.contains(':'))return false
    return n.trimEnd('/').split('/').all{it.isNotEmpty()&&it!="."&&it!=".."&&Regex("[A-Za-z0-9_.$+@()\\-]+").matches(it)}
}
internal fun verifyNativeSignedJar(path: Path, expected: String, admission: NativeAdmission) {
    check(path.isAbsolute && path.normalize()==path && Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS))
    check(!Files.isSymbolicLink(path) && Files.size(path) in 1L..(32L shl 20) && lowercaseSha.matches(expected))
    check(hexDigest(Files.readAllBytes(path))==expected)
    // Repeat the independent passive preflight's exact archive and signing
    // metadata bounds before JarFile parses signature metadata.
    val sigName=Regex("META-INF/[A-Z0-9_-]{1,8}\\.(SF|RSA|DSA|EC)")
    ZipFile(path.toFile()).use { zip ->
        var count=0;var declared=0L;var manifest=false
        val seen=HashSet<String>();val folded=HashMap<String,String>()
        for(e in zip.entries().asSequence()){
            val n=e.name
            check(++count<=4096&&safeJarPath(n)&&seen.add(n))
            val prior=folded.putIfAbsent(n.lowercase(Locale.ROOT),n)
            if(prior!=null)check(prior.endsWith(".class")&&n.endsWith(".class")&&prior.substringBeforeLast('/', "")==n.substringBeforeLast('/', ""))
            if(e.isDirectory)continue
            val lower=n.lowercase(Locale.ROOT)
            check(listOf(".jar",".apk",".dll",".so",".exe",".dylib").none { lower.endsWith(it) }&&!lower.startsWith("meta-inf/versions/"))
            check(e.size in 0L..(32L shl 20))
            declared+=e.size;check(declared<=(64L shl 20))
            val upper=n.uppercase(Locale.ROOT)
            val mf=upper=="META-INF/MANIFEST.MF"
            val sig=upper.startsWith("META-INF/")&&(listOf(".SF",".RSA",".DSA",".EC").any { upper.endsWith(it) }||upper.startsWith("META-INF/SIG-"))
            if(mf||sig){
                check(if(mf)n=="META-INF/MANIFEST.MF" else sigName.matches(n))
                check(e.size in 1L..(2L shl 20))
                val raw=zip.getInputStream(e).use{it.readNBytes((2 shl 20)+1)}
                check(raw.size.toLong()==e.size)
                manifest=manifest||mf
            }
        }
        check(manifest)
    }
    JarFile(path.toFile(),true).use { jar ->
        val list=jar.entries().asSequence().take(4097).toList()
        check(list.size in 1..4096)
        val manifestEntry=jar.getJarEntry("META-INF/MANIFEST.MF") ?: error("manifest")
        check(manifestEntry.size in 1L..(2L shl 20))
        val attr=jar.manifest.mainAttributes.keys.map{it.toString().lowercase(Locale.ROOT)}.toSet()
        check(attr.intersect(setOf("class-path","main-class","premain-class","agent-class","launcher-agent-class","boot-class-path","multi-release")).isEmpty())
        var total=0L
        var android:ByteArray?=null
        var signatureAlias:String?=null;var blockAlias:String?=null
        for(e in list){
            if(e.isDirectory)continue
            val cap=(64L shl 20)-total
            check(e.size in 0L..cap)
            // Bound every entry, including signature metadata. Actual content
            // signer verification is triggered by complete read.
            val body=jar.getInputStream(e).use{it.readNBytes((e.size+1).toInt())}
            check(body.size.toLong()==e.size);total+=body.size
            if(e.name=="AndroidManifest.xml") {check(body.size in 1..65536);android=body}
            // Only standard signature metadata may be unsigned. META-INF
            // executable/service/resource payload is never exempt.
            if(e.name=="META-INF/MANIFEST.MF")continue
            if(sigName.matches(e.name)){
                val alias=e.name.substringAfter('/').substringBeforeLast('.')
                if(e.name.endsWith(".SF")) {check(signatureAlias==null);signatureAlias=alias}
                else {check(blockAlias==null);blockAlias=alias}
                continue
            }
            val signers=e.codeSigners ?: error("unsigned")
            check(signers.size==1)
            check(hexDigest(signers.single().signerCertPath.certificates.first().encoded)==admission.signerSha256)
        }
        check(signatureAlias!=null&&signatureAlias==blockAlias)
        val raw=android ?: error("Android manifest")
        val f=DocumentBuilderFactory.newInstance()
        f.isNamespaceAware=true
        f.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING,true)
        f.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true)
        f.setFeature("http://xml.org/sax/features/external-general-entities",false)
        f.setFeature("http://xml.org/sax/features/external-parameter-entities",false)
        f.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD,"")
        f.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA,"")
        f.isXIncludeAware=false
        f.isExpandEntityReferences=false
        val root=f.newDocumentBuilder().parse(ByteArrayInputStream(raw)).documentElement
        val ns="http://schemas.android.com/apk/res/android"
        check(root.tagName=="manifest"&&root.getAttribute("package")==admission.pkg&&root.getAttributeNS(ns,"versionCode")==admission.versionCode.toString()&&root.getAttributeNS(ns,"versionName")==admission.versionName)
        val apps=root.getElementsByTagName("application")
        check(apps.length==1&&apps.item(0).parentNode==root)
        val app=apps.item(0) as Element
        val metadata=app.getElementsByTagName("meta-data")
        val fields=HashMap<String,String>()
        for(i in 0 until metadata.length){
            val e=metadata.item(i) as Element
            check(e.parentNode==app&&fields.putIfAbsent(e.getAttributeNS(ns,"name"),e.getAttributeNS(ns,"value"))==null)
        }
        check(fields["tachiyomi.extension.class"]==admission.entrypoint)
        check(jar.getJarEntry(admission.entrypoint.replace('.','/')+".class")!=null)
    }
    check(hexDigest(Files.readAllBytes(path))==expected)
}

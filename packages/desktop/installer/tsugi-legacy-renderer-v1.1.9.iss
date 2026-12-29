{Exact 71 hash-named renderer files from the independently downloaded public
v1.1.9 portable ZIP SHA256 9327db7e9b8ef0f20b006136067f873e0a77fe25ac77e3c0603e74a829142d49.
Verified SHA/path inventory on disposable Windows run 52597330287.
Legacy all-users installs have no HKLM renderer ownership record. Retire
only the exact known prior file if the new packaged stage lacks that path;
the common handle-bound exact size/hash deletion refuses modified files.}
procedure RetireLegacyMachineRendererFiles(Root: String);
begin
#if !FileExists(AddBackslash(StageDir) + "current\web\static\licenses.c1fbabe2.json")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\licenses.c1fbabe2.json', 'c1fbabe2eed28f17aeeb9abcb3c6c25cd1a165f5dc9a0d213c5811b0fd6f34fb', 220974);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\css\index.a18138d503.css")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\css\index.a18138d503.css', '8fb803f243d75b1ee7482c6c5bcdfa449e1942e78d256ca9fbc35da89b5fdce8', 782269);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\index.a07c0ed572.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\index.a07c0ed572.js', 'fcbd24c328b3c736c1bc9ee3c9c5aed98166034e8748197c7c4d176d68c4d413', 775955);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\lib-react.0e20789c5d.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\lib-react.0e20789c5d.js', '6853b17b56e32c031583acbf546be3959bd0fb2a3d8a27f80c73cb61ff108056', 218176);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\m.43fcbc691d.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\m.43fcbc691d.js', 'bcea245ad9518b81883139ff9812f6fd92a76dd14e9e38a7f72a31d5b7219f8c', 93164);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\css\async\7c.b22ce2e5e9.css")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\css\async\7c.b22ce2e5e9.css', '97873622da5ff92aac36ab5e99cd1c915fe4b69f8a4e14230c8d65414cfa0930', 656248);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\css\async\b.2716255f07.css")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\css\async\b.2716255f07.css', '61f6e398ba69b2f546a8549c18d72cdd18faccc7201bb769f78a6a3af3e04c03', 6217);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\css\async\pg.388c5b7043.css")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\css\async\pg.388c5b7043.css', '2d0374cdf1811d292fa155a9aadb62f9174cfd41816969448d2ce2e4ba7bfb3f', 825830);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\1.2674e427e6.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\1.2674e427e6.js', '1a6cb5e9ea4a1e64c9118e0e7c525b8826e11b9574ef0c5943140b17b1e981fa', 443377);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\12.e80fa2aa13.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\12.e80fa2aa13.js', '96e2f4db8c4afa7274cffb78880253b9a556d228d8ce2feedfca22e89d56931e', 423452);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\1t.05e34bce17.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\1t.05e34bce17.js', '9142a187553db958e10f5ee85d73f64e21cb4f707f2f3246b83110945de37d86', 495507);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\2.88f3bea5e2.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\2.88f3bea5e2.js', 'ded3370d9de6128d8bee14f00c4600ca8a2ca01fcc9a267898004e57a54534a8', 4537);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\2a.93bcc59426.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\2a.93bcc59426.js', '383e455230b49c755bed1cdd4d51ad43d743758b8ccd3e47ba0cf91ce3cc40af', 7896);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\2q.db20f458c6.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\2q.db20f458c6.js', '81dcddcd7132c78c32330850ad2ac05d218080832831bd35798bcdf494716eec', 420823);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\2r.ddca55eef4.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\2r.ddca55eef4.js', '78c2ae6453554ed0d1d4b5d851a65304092edbebdea76fbf45543f2294038164', 13968);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\2w.499e4300ce.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\2w.499e4300ce.js', '240ed00e0c62dabfe82d869f64a11efd54d0f37a96cded79d65ffd433e7c3359', 41577);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\3.bf03c04830.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\3.bf03c04830.js', '956ea1e62d752c1a3e12884ac5b2e3fa7f1999080021082b32c25345d4811949', 8388);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\4.4555f9d161.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\4.4555f9d161.js', '39e09d19db224b007ff791f06f24727ee2d908bbba43f29ee7fa400a546f8e3c', 420749);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\5.85deb7c65c.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\5.85deb7c65c.js', '63b42c509d0b1ae9da4a0c032172b08f5d462ffb0ca3ab5bfcee055d8df1d339', 22828);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\6.7554a343f2.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\6.7554a343f2.js', 'd2bd4be334cfb67d6385bfdabd8e63e28de860002097f23d757899ccf870b185', 420770);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\7.5494c994e8.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\7.5494c994e8.js', '0fa8e10939630f54db8f3d82aff769d7d554692b4a6376b87bf09f3226fff70d', 6953);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\7c.349d675f8d.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\7c.349d675f8d.js', 'aa03697c2fa422348a9406e1c5b06a2ff5a46e332ec7667287df67e5e9dc6359', 1714181);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\7r.15da54bbd3.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\7r.15da54bbd3.js', 'e8462d11b07cbc90a8fb00b177aa22bcbb5393644de67de7dac76b3f230b0926', 420752);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\8.27e151396e.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\8.27e151396e.js', 'd8208f6a9f45123830967fdd0c3430abd6508680803be4ae6114d885882aeabc', 481360);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\80.0debdce91a.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\80.0debdce91a.js', '933bc9d1b87bc9d1baa1034b47a84f56b4ef13306235d34ef36a1d9006a1e8bc', 672405);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\8g.c69dd6dc43.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\8g.c69dd6dc43.js', 'b9146afb8a3e556d96a2c2e79bd8a3d89bdd29d47b63f12201f389fd7c199b96', 431537);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\9.bdb2a6fa0b.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\9.bdb2a6fa0b.js', '36286df463589be0dc055822d21cf720df204076f94b7be9ed76c7002404f5ed', 9111);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\99.ee00b95f19.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\99.ee00b95f19.js', 'bb9139ddad6017dbe03e12c58124fc0539f597241010decedb80350cd18bf7a7', 13072);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\a.adb527b484.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\a.adb527b484.js', '515a8340973d97fbe3b489b82019ae2ce4c64b4d488ddbc65d2c68175fd420e3', 23310);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\b.153f1d9894.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\b.153f1d9894.js', '222807923b4b30fb85b27ddc712a1eaf8c8dd0ab8899c86757de16c5789e4d83', 4941);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\c.a3b20037fe.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\c.a3b20037fe.js', '0ec6aeadfe4828893606757d0f6c16a11b54b3b343fded160a4eedfd0bd64216', 453183);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\d.c30121b922.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\d.c30121b922.js', 'b1e960b1c33023a81c7d9d6b10f7b1cb002093a4810e3347f69d18e40aaf4487', 10707);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\e.255e006566.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\e.255e006566.js', '4476b43c14d9b55a0cb292b60790a53aecbb64e1d24995d92e5a2d3c3bc8acfc', 434920);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\e2.28d980c86e.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\e2.28d980c86e.js', '529c3047f2f14bd2b3741513ce09727055876bf28bf4daa990f13cb43abc32a5', 431720);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\e7.ce4ad36332.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\e7.ce4ad36332.js', 'f71f0833bba7d7a53546b5b958975ea05f8e01351d79d3095cb2b57dc4bcecd1', 486939);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\es.500238eb71.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\es.500238eb71.js', '3dcdd49d84b4e3b98e12ce946b094dba91d386f189ed7fc9e2000db67918fb5a', 77338);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\f.7eced6e775.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\f.7eced6e775.js', '92831851566801e95137df4b9791ec1dd591a54f01c6e09aa621c16ade48acb9', 48615);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\fi.4de3cd1642.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\fi.4de3cd1642.js', 'c1e94a632ee236b15746040d7c19120a996b9824db45e225e8a3483f36fe3877', 477855);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\g.fb6e72f6b7.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\g.fb6e72f6b7.js', 'c5b2e84d7a0300ad9c9655c8cd2fcafae49cc27032271a6a21bfbe2d89135b28', 6596);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\gj.705fb2edf9.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\gj.705fb2edf9.js', '5e4c70fb8e2a376cc279b8461af9797bf3863371710e1ba0887d88a9d3310aa4', 432221);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\i.adce0c10a3.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\i.adce0c10a3.js', '62fa8e1f9c5b4e1d3806383658a2e9fa29bc23001ff2d437e2ff4f53dbea6ada', 3426);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\j.cf46c092ba.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\j.cf46c092ba.js', 'fecb5bd58bac7c79f4ed47d4069fee087f5a537040baa7c2fefbc5b7dfaca30f', 6476);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\jassub-worker.7a5afcf43f.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\jassub-worker.7a5afcf43f.js', 'ff164a0265c6b1164f12c7b0fda126f1fe2ade8855e74a81304a5dca72c6c077', 43541);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\k.ee94b39950.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\k.ee94b39950.js', '598ecd2016b4293991c4ea98971e5d848bc514580e78eb5543bf83880da23953', 667247);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\l.37d1051443.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\l.37d1051443.js', 'e34d92c8beeb8568b9ada7150ad8cc40ed3c7f0c65942b0d09d4645fa3fea39c', 13525);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\le.7c95aaed78.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\le.7c95aaed78.js', '9e10e21be9f1df6e15ac42eb9620171ebe5e1948c3e3bc1617ce9c141b9a759a', 425965);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\lee.b70e97b518.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\lee.b70e97b518.js', '4f4bce82f0a1b312710aa13c18907fda0f316d4093553ed584ee07d682b8bf2e', 422102);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\li.e8b36a3fa5.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\li.e8b36a3fa5.js', '3558047afa747834ca862b6f7598884335f7e90a18c792cd1d1701d92d354bde', 169276);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\lt.9ac6294c21.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\lt.9ac6294c21.js', '77da3b37f073a1ab772da8ada9ec6bad53b1413171ce92328fc105ac3a462878', 622381);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\m2.9b4456304a.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\m2.9b4456304a.js', 'cdb6aaa5cb5ca41f3cc54118a3e8e778a662b721aec056bab24c98beaaecb3a4', 52115);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\n.fca805dedf.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\n.fca805dedf.js', 'f5715b27cdf1b76f4279a4211830cf8bcb8c9e918a70e3eb99e6042362421c78', 10311);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\nq.4972f51162.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\nq.4972f51162.js', '6331798d99c155422b876cd30575c677e12fd0f21eb6ad32aa8d74c4fe4013f2', 738211);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\o.dfe55ce64c.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\o.dfe55ce64c.js', '4acbd9182bf6dfbe1bceef8af06fa2b778f7e87c4e1f86a6310a881abbdd872d', 5033);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\op.167483188f.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\op.167483188f.js', '49ca5db9f468ce020e949ce4f11ad358caf2f69ad34aafe9c75651e81bd4ba65', 21588);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\p.14eb58410a.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\p.14eb58410a.js', '52811b910049fbb076184d2239aeb1dbc7855e401ca0be9fb24c9e9bab7a7c70', 586374);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\pg.7bccd4d87a.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\pg.7bccd4d87a.js', '7e9db68e8b6beb7c91e9259896dffc58eaa0bb8e8d3d73d0dbdeb83dbc44e845', 2005318);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\q.426b133b2c.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\q.426b133b2c.js', '1ef86f6ff34b0d5ca0e36bc01b9c4bde6f5e48b31e47c30d02f42d680a001cbf', 3289);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\q4.f60f30bb3b.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\q4.f60f30bb3b.js', 'dc46f3c654e1ddc195a802c535331e65bbf15f3ac0b9427b743c69f3923cc1f6', 20516);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\q6.b72c3a8b78.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\q6.b72c3a8b78.js', '3978841c8069846d103e17b3f73ff22eaded59cc89f8e382a75523668fa34e38', 427813);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\r.bcf2d451b3.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\r.bcf2d451b3.js', 'dcb6f12711c06caec9a461de6129da70c6dc01297fbbf4b50a94de0fbaf32ce6', 9915);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\ra.37d31c735b.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\ra.37d31c735b.js', '99cff69db4456d1a49a0e9162d96bb0ef608aeed0dc23b5125806ccb404ad791', 424045);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\rv.a4cf70b4f9.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\rv.a4cf70b4f9.js', 'fdd495d049281ab28da837d4e3c952189f44c63f7603181c8d2a31adc3c3d3d2', 367130);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\ry.5f74a75a63.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\ry.5f74a75a63.js', 'be169e0af03f4c00f1ad36545b3aa26113e1c502f1b20569344b6f795e89438f', 75438);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\s.79d8ce1689.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\s.79d8ce1689.js', '6ecc3b590e82be0e6d88c32f11226098b8446a934b517b8e4a24f1e672b95bea', 432981);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\t.01d52df376.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\t.01d52df376.js', '28889639629c4445d02ec1ff9b5606b9647c01ae11133922b8ee9b1958d68729', 445155);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\v.56f14738c7.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\v.56f14738c7.js', '1daf4f2a2815ed00e047af1dadd65ffba62a352f3600c8b3507d234d748350b3', 4061);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\x.84deafd6d7.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\x.84deafd6d7.js', '12b9df1a33e911f546caceb206588c31136ddadf900aa0bb644bd637e05894ac', 2990);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\y.7aeb93a192.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\y.7aeb93a192.js', 'f8349ff8479940dfa6472e5265c49639f183fc6312c538130dcc15dd7b413027', 476627);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\yv.490d0a785c.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\yv.490d0a785c.js', '5444c02888f9b336d913929cb7404ed1520cdb8c5f867c4e5eacfec674673524', 490301);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\z.5c31e53b81.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\z.5c31e53b81.js', '27b6cb78876514e73b8931343bbb510cab08cdad35e7f399778c013b28d80116', 1822);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\zm.0b436b6425.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\zm.0b436b6425.js', 'a443c16ef0b8dd1837c441d081524f32d3d21eab2456ee1b36cebc4f64a910a5', 542294);
#endif
end;

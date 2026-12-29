{Exact 33 obsolete renderer assets from official v1.1.7 ZIP
SHA256 a145646667e4d4b311d99a648994d2e81babb734a19ba7c12c7dce2a636dd2d8.
Compared with verified v1.1.8 candidate A ZIP; inventory QA run 52528579235.
If a later package still contains a path, omit it from retirement at compile time.
Do not expand this list with wildcards or unverified user files.}
procedure RetireLegacyRendererFiles(Root: String);
begin
#if !FileExists(AddBackslash(StageDir) + "current\web\static\css\async\pg.bde05ec889.css")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\css\async\pg.bde05ec889.css', '524b6e8f70a572e624c2fe5e05d56e4ddadc7d8825e41894b05d2e7d8e9f598b', 825547);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\css\async\u.366fdbdb29.css")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\css\async\u.366fdbdb29.css', 'd0f29617f438ed8ece6d50da9af07990ddebffc0b3284cca26399220fc503a65', 656448);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\css\index.fc455ce603.css")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\css\index.fc455ce603.css', '65bdc1a56b5ac7f3c053f785e8dbe725e5eb0aca6068ef44756e9379fdf538b8', 782610);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\1.c7ee7d5886.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\1.c7ee7d5886.js', '6fc890e3a6ef2806c16470e20d05a34fa57bf943bd367bf979a32980ac4d7b01', 444394);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\12.a5b4c41736.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\12.a5b4c41736.js', 'a901619ed467ae91efdfd264350aa2ed133449db5444c439c3bf08996b983d39', 424412);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\2q.027d5dbf08.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\2q.027d5dbf08.js', 'f252198d7d589677ba5dc61e5997bea6f92aa0fa279c884e3403ce68d7fe8156', 421783);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\4.b44b69ad5d.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\4.b44b69ad5d.js', '80f69161145e4a2203def7e2ab71aaa3f39303f2fa990ae55ba82db79910bba1', 421709);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\6.d950dd1d85.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\6.d950dd1d85.js', 'a5c88b5a9fedabf62544591ccd1e390a3298852c4a4c4f015122500c17d38103', 421730);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\7r.b7859b309d.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\7r.b7859b309d.js', '0b807d8a186e8aaa55a014979e5f6bf7b6c60e8dcc94f43616ff1913374745ff', 421712);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\8.e19a820526.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\8.e19a820526.js', 'd5039addff777ccfdccc948ca9909d278e08ae9f345e4ee274caaa8ca448373a', 482320);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\8g.49b12b225d.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\8g.49b12b225d.js', '49a27a970c0e3489f019693ebefcc286c4e9843ff8f9b43c58ea5f4e876b9eab', 432497);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\c.9b48b604ae.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\c.9b48b604ae.js', 'c57c2d9c899292f02ffee485917f23d33aa0a0c76768d01c4de437b8a3b9cff5', 454143);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\e.a529cd5679.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\e.a529cd5679.js', 'd84e4a077a6ebab93261b945e8954a394bb01f297b6bf3b842890b0401fbee16', 435880);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\e2.ee83611d22.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\e2.ee83611d22.js', '145b55c086aee30172450e5f18a621f22af5c37102bc5d0450401e1695870b97', 432680);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\e7.1d929195b1.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\e7.1d929195b1.js', '24188370c1930fda826ff8db2e63687f8dea78e92043dcb137ba85f442df8759', 488304);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\fi.c6c9a10c97.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\fi.c6c9a10c97.js', '9c0a12fda1d7f68add638e22c015d409122cb1441d9b8f4778182a66d39d4f48', 479027);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\gj.1e7593a0ab.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\gj.1e7593a0ab.js', 'dab67b9b18df476c04bb7f30dd1f65245d1ef32b266370f271f3bcd6bdd605d4', 433181);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\k.a6b7542ee3.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\k.a6b7542ee3.js', 'ebfa434e8aa287dcf0717fb171812bebb22febf9325a1115fdc326b9bbeb80af', 669481);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\le.9ee1b9e293.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\le.9ee1b9e293.js', '7958a32fdf5383f439c6d770427cbe04bad8ef3c92b5d566856b47faadc2b321', 426925);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\lee.b425832c15.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\lee.b425832c15.js', '039354f2381455269905dc99a804d89573da14a7d32f3ee35ca122925bd8664f', 423062);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\lt.47d3f57a9a.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\lt.47d3f57a9a.js', '958472924337dd10664605298ffbcfc80dc942316f793e7cafb796c1565fa060', 623605);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\nq.3db4136b9f.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\nq.3db4136b9f.js', '4dc13512e69a15e08c283685f7679a66096d9332edaf3d717322e4c4de0dbef1', 739479);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\pg.1df6a192ab.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\pg.1df6a192ab.js', 'b83dbc4bcf88a71d9bc34f11ca0e44c97b1877f0da60ef16ee781b75e4026b3c', 2004826);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\q6.6fa1c1e633.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\q6.6fa1c1e633.js', '405d04737ef5510a5747cd000e6394eeef2025a3735955387371553651871c3c', 428773);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\ra.647e8597fb.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\ra.647e8597fb.js', '4fc3d25202e878453337c1a14ee777e1ef046ebb4183a1b400db24545bf03084', 425005);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\s.05f2dbf8c6.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\s.05f2dbf8c6.js', '30940319a3b3e12d6b5d63ec410ab57c6a73df75cd2af246bcf891ffd0b7ded1', 433941);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\t.ee4f8906f3.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\t.ee4f8906f3.js', '4e5d7104507445a22460489bd3ba18ee669162649ee1e3676f65452618c671c0', 446115);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\u.23fc261a5f.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\u.23fc261a5f.js', '76e26cc3a9a0a76029ae675c4fda5b5e6d21a1a04901d38bdd68a16c64c5f509', 1719512);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\y.6b6e32b085.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\y.6b6e32b085.js', '9e0b7688f0f314d4dcf514e4a3d6b0df6e5deb7683e419f6547d76dbb9649c04', 477749);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\yv.e56b7acce4.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\yv.e56b7acce4.js', '51200dee8612cfdf3923b06684ce8a85cc45a1e062fe89ccd4c870231f4f2e42', 491590);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\async\zm.5ebbaf99bb.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\async\zm.5ebbaf99bb.js', 'acf7c00e223bfa98c0ab701a1a0ed68ffbd5aa50d185fe1c589a9485880aa144', 543824);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\js\index.53a2089cca.js")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\js\index.53a2089cca.js', '45e3ddf0045b90fbc18a47a02aa2e18cdd4ceab37c56cf9ae2e05a7e1686a7c8', 776905);
#endif
#if !FileExists(AddBackslash(StageDir) + "current\web\static\licenses.7cb8e106.json")
  RetireVerifiedLegacyRendererFile(Root, 'current\web\static\licenses.7cb8e106.json', '7cb8e106b95fbf8a5c8009ae0eccbd5d9e6576d67841d8829c385d7928c58dbc', 220974);
#endif
end;

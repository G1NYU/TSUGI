/* Original launch-only control: no CRT, no file/network/UI access. */
__declspec(dllimport) void __stdcall ExitProcess(unsigned long code);
void probe_main(void) { ExitProcess(53); }

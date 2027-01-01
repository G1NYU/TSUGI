/* Authored diagnostic control only. No CRT, no input, no provider or file access.
 * The only output is a fixed marker to an already inherited stdout pipe. */
__declspec(dllimport) void* __stdcall GetStdHandle(unsigned long);
__declspec(dllimport) int __stdcall WriteFile(void*, const void*, unsigned long, unsigned long*, void*);
__declspec(dllimport) __declspec(noreturn) void __stdcall ExitProcess(unsigned long);
static const char marker[] = "QA-LOADER-CONTROL entry\n";
void __stdcall qa_entry(void) {
    unsigned long written = 0;
    void* out = GetStdHandle((unsigned long)-11);
    if (!out || out == (void*)~(unsigned __int64)0 || !WriteFile(out, marker, (unsigned long)(sizeof(marker)-1), &written, 0) || written != (unsigned long)(sizeof(marker)-1))
        ExitProcess(90);
    ExitProcess(0);
}

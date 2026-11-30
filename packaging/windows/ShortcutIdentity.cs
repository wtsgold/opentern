// Shell-link file metadata only; no UI automation or Explorer manipulation.
using System;
using System.Runtime.InteropServices;
public static class ShortcutIdentity {
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    static extern void SHChangeNotify(uint change, uint flags, string item, IntPtr unused);
    public static void Notify(string path) { SHChangeNotify(0x2000, 0x1005, path, IntPtr.Zero); }
    [StructLayout(LayoutKind.Sequential)] struct PropertyKey {
        public Guid Format; public uint Id;
        public PropertyKey(Guid format, uint id) { Format = format; Id = id; }
    }
    [StructLayout(LayoutKind.Explicit, Size=24)] struct PropVariant {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public IntPtr Text;
    }
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore {
        void GetCount(out uint count);
        void GetAt(uint index, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        void SetValue(ref PropertyKey key, ref PropVariant value);
        void Commit();
    }
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
    static extern void SHGetPropertyStoreFromParsingName(string path, IntPtr bind, uint flags,
        ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant value);
    static PropertyKey Key() { return new PropertyKey(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5); }
    public static void Write(string path, string id) {
        var iid = typeof(IPropertyStore).GUID; IPropertyStore store;
        SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, 2, ref iid, out store);
        var key = Key(); var value = new PropVariant { Type = 31, Text = Marshal.StringToCoTaskMemUni(id) };
        try { store.SetValue(ref key, ref value); store.Commit(); }
        finally { PropVariantClear(ref value); Marshal.FinalReleaseComObject(store); }
    }
    public static string Read(string path) {
        var iid = typeof(IPropertyStore).GUID; IPropertyStore store;
        SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, 0, ref iid, out store);
        var key = Key(); PropVariant value;
        try {
            store.GetValue(ref key, out value);
            try { return value.Type == 31 ? Marshal.PtrToStringUni(value.Text) : null; }
            finally { PropVariantClear(ref value); }
        } finally { Marshal.FinalReleaseComObject(store); }
    }
}

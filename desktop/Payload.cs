using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text.RegularExpressions;

[assembly: AssemblyTitle("Oyudent Warehouse Agent")]
[assembly: AssemblyDescription("Oyudent Warehouse Desktop")]
[assembly: AssemblyVersion("2.8.1.0")]

internal static class Payload
{
    const string Folder = "Oyudent-Warehouse-Agent-v2";
    static readonly StringComparison IC = StringComparison.OrdinalIgnoreCase;

    static FileAttributes? Attributes(string file)
    {
        try
        {
            FileAttributes attr = File.GetAttributes(file);
            if ((attr & FileAttributes.ReparsePoint) != 0)
                throw new IOException("A link was found in the installation path. Move the EXE to a clean folder.");
            return attr;
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    static void CheckDirectory(string path)
    {
        FileAttributes? attr = Attributes(path);
        if (attr != null && (attr.Value & FileAttributes.Directory) == 0)
            throw new IOException("A file occupies a required folder. Move the EXE to a clean folder.");
    }

    static string Destination(string root, ZipArchiveEntry entry)
    {
        string name = entry.FullName.Replace('\\', '/');
        if (!name.StartsWith(Folder + "/", StringComparison.Ordinal))
            throw new InvalidDataException("Unexpected package root.");
        string rel = name.Substring(Folder.Length + 1).TrimEnd('/');
        if (rel.Length == 0 && entry.Name == "") return null;
        string[] parts = rel.Split('/');
        if (parts.Length > 2 || (parts.Length == 2 && parts[0] != "public" && parts[0] != "test"))
            throw new InvalidDataException("Unexpected package folder.");
        foreach (string part in parts)
            if (!Regex.IsMatch(part, @"\A[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\z") || part.EndsWith(".") ||
                Regex.IsMatch(part, @"\A(con|prn|aux|nul|com\d|lpt\d)(\.|$)", RegexOptions.IgnoreCase))
                throw new InvalidDataException("Invalid name in package.");
        string file = Path.GetFullPath(Path.Combine(root, rel.Replace('/', '\\')));
        if (!file.StartsWith(root + "\\", IC))
            throw new InvalidDataException("File outside application directory.");
        if (entry.Name == "")
        {
            CheckDirectory(file);
            return null;
        }
        if (parts.Length == 2) CheckDirectory(Path.GetDirectoryName(file));
        return file;
    }

    static bool Matches(string file, byte[] contents)
    {
        if (Attributes(file) == null) return false;
        byte[] block = new byte[8192];
        using (FileStream input = File.OpenRead(file))
        {
            bool same = input.Length == contents.Length;
            int offset = 0;
            while (same && offset < contents.Length)
            {
                int size = input.Read(block, 0, block.Length);
                if (size == 0) { same = false; break; }
                for (int i = 0; i < size; i++)
                    if (block[i] != contents[offset + i]) { same = false; break; }
                offset += size;
            }
            if (same) return true;
        }
        throw new IOException("An existing program file differs: " + file +
            "\nYour file was preserved. Put the EXE in a new folder and run it there.");
    }

    public static void Extract(string root)
    {
        CheckDirectory(root);
        var files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Warehouse.zip"))
        using (var archive = new ZipArchive(resource, ZipArchiveMode.Read))
        {
            long total = 0;
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                string path = Destination(root, entry);
                if (path == null) continue;
                if (entry.Length > 8 * 1024 * 1024 || (total += entry.Length) > 32 * 1024 * 1024)
                    throw new InvalidDataException("Unexpected package size.");
                using (Stream src = entry.Open())
                using (var dst = new MemoryStream())
                {
                    src.CopyTo(dst);
                    if (dst.Length != entry.Length) throw new InvalidDataException("Incomplete package.");
                    files.Add(path, dst.ToArray());
                }
            }
        }
        foreach (string required in new[] { "Start-Warehouse.cmd", "Find-Node.cmd", "warehouse.mjs", @"public\index.html" })
            if (!files.ContainsKey(Path.Combine(root, required))) throw new InvalidDataException("Missing " + required);
        var uninstalled = new List<string>();
        foreach (var pair in files)
            if (!Matches(pair.Key, pair.Value)) uninstalled.Add(pair.Key);
        foreach (string path in uninstalled)
        {
            string parent = Path.GetDirectoryName(path);
            CheckDirectory(root);
            CheckDirectory(parent);
            Directory.CreateDirectory(parent);
            string tmp = Path.Combine(parent, Guid.NewGuid().ToString("N") + ".tmp");
            bool created = false;
            try
            {
                using (var dst = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    created = true;
                    dst.Write(files[path], 0, files[path].Length);
                }
                File.Move(tmp, path);
                created = false;
            }
            finally { if (created) File.Delete(tmp); }
        }
        Console.WriteLine("Verified {0} program files. Added {1}.", files.Count, uninstalled.Count);
    }

}

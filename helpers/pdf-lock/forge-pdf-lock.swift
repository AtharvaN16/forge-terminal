// forge-pdf-lock — opens a password-protected PDF for a page operation, and
// locks the result again with the same password (Mac only: Apple's PDFKit).
//
//   forge-pdf-lock open <file>   stdin: {"password": "…", "needs": "assembly" | "changes"}
//                                stdout: one JSON line, then the unlocked PDF's bytes
//   forge-pdf-lock allows <file> assembly|changes
//                                exit 0 when the file allows that change without
//                                a password, 3 when its lock forbids it
//   forge-pdf-lock seal          stdin: {"password": "…", "open": bool, "owner": bool,
//                                        "permissions": n}, a newline, then a PDF's bytes
//                                stdout: the locked PDF's bytes
//
// The password only ever arrives on stdin, never in an argument (other users
// can read a process's arguments). Nothing unlocked is written to disk here:
// the bytes go back to Forge, which holds them in memory.
//
// open's JSON line says what the lock was, so seal can put the same one back:
//   {"owner": bool, "permissions": n, "encrypted": bool}
// "owner": the password given is the owner's (full rights), so it stays the
// owner's. "permissions": what someone without the owner's password may do,
// as PDFKit's PDFAccessPermissions bits.
//
// Exit codes: 0 done; 2 the password does not open it; 3 the file's lock
// does not allow this change (and the password given is not the owner's);
// 1 anything else, with one line on stderr.
//
// Built by scripts/build.mjs on macOS; original Forge code, MIT.
import Foundation
import PDFKit

func fail(_ status: Int32, _ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(status)
}

/// The first line of stdin as a JSON object, and every byte after it.
func readInput() -> ([String: Any], Data) {
    let all = FileHandle.standardInput.readDataToEndOfFile()
    let newline = all.firstIndex(of: 0x0A) ?? all.endIndex
    guard let header = try? JSONSerialization.jsonObject(with: all[all.startIndex..<newline]) as? [String: Any]
    else { fail(1, "forge-pdf-lock: the first line of stdin is not a JSON object") }
    let rest = newline < all.endIndex ? all[all.index(after: newline)...] : Data()
    return (header, Data(rest))
}

func writeOut(_ data: Data) {
    FileHandle.standardOutput.write(data)
}

/// The bit `needs` names: page management, or changes to the content.
func neededBit(_ needs: String?) -> PDFAccessPermissions {
    needs == "changes" ? .allowsDocumentChanges : .allowsDocumentAssembly
}

/**
 * A copy with no lock. Writing the unlocked document itself keeps the most
 * (form fields too), but PDFKit sometimes writes it still encrypted, as when
 * the owner's password opened it (measured). Then the pages move into a new
 * document instead: they keep their annotations and the outline still points
 * at the same page objects, but a form's fields stop being fillable.
 */
func unlockedCopy(_ doc: PDFDocument) -> Data? {
    if let whole = doc.dataRepresentation(), let check = PDFDocument(data: whole), !check.isEncrypted {
        return whole
    }
    let copy = PDFDocument()
    for i in 0..<doc.pageCount {
        guard let page = doc.page(at: i) else { return nil }
        copy.insert(page, at: copy.pageCount)
    }
    if let attributes = doc.documentAttributes { copy.documentAttributes = attributes }
    if let outline = doc.outlineRoot { copy.outlineRoot = outline }
    return copy.dataRepresentation()
}

func open(_ path: String) {
    let (header, _) = readInput()
    let password = header["password"] as? String ?? ""
    guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else {
        fail(1, "forge-pdf-lock: PDFKit cannot read this file")
    }
    // Read before unlocking: the rights of someone without the owner's password.
    let before: UInt? = doc.isLocked ? nil : doc.accessPermissions.rawValue
    if !password.isEmpty { _ = doc.unlock(withPassword: password) }
    if doc.isLocked { exit(2) }

    let owner = doc.permissionsStatus == .owner
    // Opened by the owner's password with nothing read before: who else may
    // do what is not known, and only that password opens the copy anyway.
    let permissions = before ?? (owner ? UInt(0xFF) : doc.accessPermissions.rawValue)
    if !owner && (permissions & neededBit(header["needs"] as? String).rawValue) == 0 { exit(3) }

    guard let data = unlockedCopy(doc) else { fail(1, "forge-pdf-lock: PDFKit could not copy the pages") }
    // Not encrypted after all: there is no lock to put back.
    let lock: [String: Any] = ["owner": owner, "permissions": permissions, "encrypted": doc.isEncrypted]
    guard let line = try? JSONSerialization.data(withJSONObject: lock) else { exit(1) }
    writeOut(line + Data([0x0A]) + data)
}

func seal() {
    let (header, bytes) = readInput()
    let password = header["password"] as? String ?? ""
    let open = header["open"] as? Bool ?? true
    let owner = header["owner"] as? Bool ?? false
    // A file that opened without a password, and no owner's password given,
    // is the one case sealed with no password the person knows.
    if password.isEmpty && (open || owner) { fail(1, "forge-pdf-lock: seal needs the password") }
    guard let doc = PDFDocument(data: bytes) else { fail(1, "forge-pdf-lock: PDFKit cannot read these bytes") }
    let permissions = (header["permissions"] as? NSNumber)?.uintValue ?? 0xFF
    var options: [AnyHashable: Any] = [
        // Not the owner's password: an owner password no one knows keeps the
        // same limits on the copy that the original had.
        PDFDocumentWriteOption.ownerPasswordOption: owner ? password : UUID().uuidString + UUID().uuidString,
        PDFDocumentWriteOption.accessPermissionsOption: NSNumber(value: permissions),
        PDFDocumentWriteOption(rawValue: kCGPDFContextEncryptionKeyLength as String): 128,
    ]
    if open { options[PDFDocumentWriteOption.userPasswordOption] = password }
    guard let data = doc.dataRepresentation(options: options) else {
        fail(1, "forge-pdf-lock: PDFKit could not lock the file")
    }
    writeOut(data)
}

/// Whether a file that opens without a password allows this change as it is.
func allows(_ path: String, _ needs: String) {
    guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else {
        fail(1, "forge-pdf-lock: PDFKit cannot read this file")
    }
    if doc.isLocked { exit(2) }
    let owner = doc.permissionsStatus == .owner
    exit(owner || (doc.accessPermissions.rawValue & neededBit(needs).rawValue) != 0 ? 0 : 3)
}

let argv = CommandLine.arguments
switch argv.count > 1 ? argv[1] : "" {
case "open" where argv.count == 3: open(argv[2])
case "allows" where argv.count == 4: allows(argv[2], argv[3])
case "seal" where argv.count == 2: seal()
default: fail(1, "usage: forge-pdf-lock open <file> | allows <file> assembly|changes | seal")
}

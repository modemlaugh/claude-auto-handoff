#!/usr/bin/env bash
# tests for the privacy gate (bin/privacy-gate.py) and the git hooks that run
# it (git-hooks/pre-push and git-hooks/pre-commit), through real pushes to a
# scratch remote and real commits.
#
# the gate refuses a push that carries a file off the published list, in any
# new commit (history is published, not only the tip); a keyword hit in a new
# commit's files, in a path or in a commit message; and each push whose new
# content the judging reader does not call clean. the keywords are the gate
# home's keyword list and the name of each folder in the projects folder it
# names, read at each run. an approval is keyed by the digest of what the
# reader read, so the same content is not read twice. the reader also reads
# the name of each ref a push writes and each header of a new commit, since
# a push publishes them too, and the gate reads the objects that a push
# sends, not what a replace ref shows in their place. the text mode does the
# same for a text bound for the public repo (a pull request body, an issue
# comment).
#
# the commit check (pre-commit, and pre-merge-commit for a merge commit)
# refuses a commit that adds or changes a file that is not on the published
# list as staged; it needs no gate home.
#
# hermetic: every file is in one mktemp folder, and git reads none of the
# host's config. the reader is a stand-in script: no model is called.
# env: GATE (default bin/privacy-gate.py) and HOOKS (default git-hooks) are
#      the files under test.

set -u
command -v exiftool >/dev/null 2>&1 || { echo "FAIL: exiftool is required (brew install exiftool; apt-get install libimage-exiftool-perl)"; exit 1; }
cd "$(dirname "$0")/.." || exit 1
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
unset PRIVACY_GATE_HOME PRIVACY_GATE_READER PRIVACY_GATE_STATE PRIVACY_GATE_CHUNK_BYTES PRIVACY_GATE_TIMEOUT
GATE="${GATE:-bin/privacy-gate.py}"
HOOKS="${HOOKS:-git-hooks}"
[ -f "$GATE" ] || { echo "FAIL: no gate at $GATE"; exit 1; }
[ -f "$HOOKS/pre-push" ] || { echo "FAIL: no pre-push hook in $HOOKS"; exit 1; }
[ -f "$HOOKS/pre-commit" ] || { echo "FAIL: no pre-commit hook in $HOOKS"; exit 1; }
WORK=$(mktemp -d) || exit 1
trap 'rm -rf "$WORK"' EXIT
export PRIVACY_GATE_STATE="$WORK/state"
fails=0

# check <name> <want exit> <want text or ""> <command...>
check() {
  local name=$1 want=$2 text=$3 code
  shift 3
  "$@" >"$WORK/out" 2>&1
  code=$?
  if [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want): $(tr '\n' '|' <"$WORK/out" | cut -c1-400)"
    fails=$((fails + 1))
  elif [ -n "$text" ] && ! grep -qF -- "$text" "$WORK/out"; then
    echo "FAIL: $name (no '$text'): $(tr '\n' '|' <"$WORK/out" | cut -c1-400)"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}
# truth <name> <command...>: passes when the command succeeds.
truth() {
  local name=$1
  shift
  if "$@"; then echo "PASS: $name"; else echo "FAIL: $name"; fails=$((fails + 1)); fi
}

# -- the gate home: the private side --
home="$WORK/home"
projects="$WORK/projects"
mkdir -p "$home" "$projects/otherproject" "$projects/commonword" || exit 1
printf '# keywords\nsecretproject\nticket-[0-9]+\n' >"$home/keywords.txt"
printf 'README.md\tJane Secretproject\n' >"$home/allowed.txt"
conf() {
  {
    echo "keywords keywords.txt"
    echo "allowed allowed.txt"
    echo "projects $projects"
    echo "not-a-keyword commonword"
    echo "identity Pub Lisher <1+secretproject@users.noreply.example>"
  } >"$home/gate.conf"
}
conf

# -- the reader stand-in: it keeps what it was given and counts its calls --
cat >"$WORK/reader.sh" <<EOF
#!/bin/sh
cat >"$WORK/reader-last"
cat "$WORK/reader-last" >>"$WORK/reader-all"
echo call >>"$WORK/reader-calls"
if grep -q FLAGME "$WORK/reader-last"; then echo "it names a private thing"; echo "VERDICT: FINDINGS"; exit 0; fi
if grep -q GARBLE "$WORK/reader-last"; then echo "I am not sure what to say"; exit 0; fi
if grep -q FAILME "$WORK/reader-last"; then exit 3; fi
if grep -q SLOWME "$WORK/reader-last"; then sleep 4; fi
echo "nothing private"
echo "VERDICT: CLEAN"
EOF
calls() { if [ -f "$WORK/reader-calls" ]; then wc -l <"$WORK/reader-calls" | tr -d ' '; else echo 0; fi; }
calls_are() { [ "$(calls)" = "$1" ]; }
calls_at_least() { [ "$(calls)" -ge "$1" ]; }
not_read() { ! grep -qF -- "$1" "$WORK/reader-last"; }

# -- a guard first: the gate ends on a line where a decoded match does not
# count. after such a match the search goes on one character after its start,
# finds nothing more, and ends. a gate that never ends there would hold every
# later case, so the guard runs it under a time limit of its own, and when
# the gate has not ended the suite stops right here. the guard reads and
# writes only under its own folder: a gate home with one keyword and an empty
# projects folder, a reader stand-in of its own that answers as the suite's
# does for a clean text and counts nothing, and a state folder of its own.
# the line is a hyphen's reference followed by two letters; its keyword
# matches the letters only after a hyphen, which the line as spelled does not
# hold, and the letters hold no reference. the reference is built with
# printf --
# bounded <seconds> <command...>: the command, and all that it starts,
# stopped when it has not ended after that many seconds (exit 124 then).
bounded() {
  python3 -I -c 'import os, signal, subprocess, sys
p = subprocess.Popen(sys.argv[2:], start_new_session=True)
try:
    sys.exit(p.wait(timeout=float(sys.argv[1])))
except subprocess.TimeoutExpired:
    os.killpg(p.pid, signal.SIGKILL)
    p.wait()
    print(f"no end inside {sys.argv[1]} seconds")
    sys.exit(124)' "$@"
}
end_guard="$WORK/end-guard"
mkdir -p "$end_guard/home" "$end_guard/projects" "$end_guard/state" || exit 1
printf 'keywords keywords.txt\nprojects %s\n' "$end_guard/projects" >"$end_guard/home/gate.conf" || exit 1
printf '# keywords\n(?<=-)xx\n' >"$end_guard/home/keywords.txt" || exit 1
printf '&#%s;xx\n' 45 >"$end_guard/line.txt" || exit 1
printf '#!/bin/sh\ncat >/dev/null\necho "nothing private"\necho "VERDICT: CLEAN"\n' >"$end_guard/reader.sh" || exit 1
# gate_ends: the text mode on that one line ends inside a minute, exits 0,
# reports no hit, and prints no Python traceback. when it has not ended, it
# leaves the marker no-end in the guard's folder.
gate_ends() {
  local code
  bounded 60 env PRIVACY_GATE_HOME="$end_guard/home" PRIVACY_GATE_READER="sh $end_guard/reader.sh" \
    PRIVACY_GATE_STATE="$end_guard/state" python3 -I "$GATE" text "$end_guard/line.txt" >"$end_guard/out" 2>&1
  code=$?
  echo "the gate exited $code"
  cat "$end_guard/out"
  [ "$code" -eq 124 ] && : >"$end_guard/no-end"
  [ "$code" -eq 0 ] && ! grep -qF "holds a match" "$end_guard/out" && ! grep -qF Traceback "$end_guard/out"
}
check "the gate ends on a line where a decoded match does not count, and the search goes on after it" 0 "" gate_ends
if [ -e "$end_guard/no-end" ]; then
  echo "the suite stops here: the gate did not end on one line in 60 seconds, and every later case would wait for it in the same way"
  exit 1
fi

# -- the public repo: a scratch remote, seeded with listed files --
remote="$WORK/remote.git"
pub="$WORK/pub"
git init -q --bare "$remote" || exit 1
git init -q -b main "$pub" || exit 1
g() { git -C "$pub" "$@"; }
g config user.email t@example.com && g config user.name t || exit 1
mkdir -p "$pub/bin" "$pub/release" "$pub/handoff" || exit 1
cp "$GATE" "$pub/bin/privacy-gate.py" && cp -R "$HOOKS" "$pub/git-hooks" || exit 1
printf 'release/published-paths.txt\nREADME.md\nhandoff/\nbin/privacy-gate.py\ngit-hooks/\n' >"$pub/release/published-paths.txt"
printf 'a plugin\n' >"$pub/README.md"
printf 'a\n' >"$pub/handoff/a.txt"
g add -A && g commit -q -m "start" && g remote add origin "$remote" && g push -q origin main || exit 1
g config core.hooksPath git-hooks && g config privacy-gate.home "$home" && g config privacy-gate.reader "sh $WORK/reader.sh" || exit 1

# on <branch>: a fresh branch from main, the working tree clean.
on() { g checkout -q -B "$1" main && g clean -q -fdx; }
# put <path> <content>: write a file and stage it.
put() { mkdir -p "$pub/$(dirname "$1")" && printf '%s\n' "$2" >"$pub/$1" && g add -- "$1"; }
commit() { g commit -q --no-verify -m "$1"; }
push() { g push -q origin "HEAD:refs/heads/$(g rev-parse --abbrev-ref HEAD)"; }
dry() { g push -q --dry-run origin "HEAD:refs/heads/$(g rev-parse --abbrev-ref HEAD)"; }
on_remote() { git -C "$remote" rev-parse -q --verify "refs/heads/$1" >/dev/null; }
not_on_remote() { ! on_remote "$1"; }

# -- hidden details: fixtures are made here, never stored as binary files --
cat >"$WORK/details.py" <<'PYFIX'
import struct, sys, zlib
kind, value, path = sys.argv[1:]
def chunk(name, body):
    return struct.pack('>I', len(body)) + name + body + struct.pack('>I', zlib.crc32(name + body))
def tiff(gps=False, tag=315):
    # One ASCII artist, or a GPS directory with a latitude in rationals.
    if gps:
        return (b'II*\0' + struct.pack('<I', 8) + struct.pack('<H', 1) +
                struct.pack('<HHII', 34853, 4, 1, 26) + bytes(4) +
                struct.pack('<H', 1) + struct.pack('<HHII', 2, 5, 3, 44) + bytes(4) +
                struct.pack('<IIIIII', 1, 1, 2, 1, 3, 1))
    data = value.encode() + bytes(1)
    return (b'II*\0' + struct.pack('<I', 8) + struct.pack('<H', 1) +
            struct.pack('<HHII', tag, 2, len(data), 26) + bytes(4) + data)
def png(before=b'', after=b'', palette=b''):
    colour = 3 if palette else 2
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, colour, 0, 0, 0)) + before + palette +
            chunk(b'IDAT', zlib.compress(bytes(2 if palette else 4))) + after + chunk(b'IEND', b''))
def jpeg(marker, body):
    return b'\xff\xd8\xff' + marker + struct.pack('>H', len(body) + 2) + body + b'\xff\xda\0\x08\x01\x01\0\0?\0\xff\xd9'
def xmp(body, name='dc', space='http://purl.org/dc/elements/1.1/'):
    return ('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
            f'<rdf:Description rdf:about="" xmlns:{name}="{space}">{body}</rdf:Description></rdf:RDF></x:xmpmeta>').encode()
def items(tag, texts):
    return f'<{tag}><rdf:Bag>' + ''.join(f'<rdf:li>{t}</rdf:li>' for t in texts) + f'</rdf:Bag></{tag}>'
def packed(packet):
    # XMP in a compressed text chunk, which the scan of the raw bytes cannot read.
    return chunk(b'iTXt', b'XML:com.adobe.xmp\0\x01\0\0\0' + zlib.compress(packet))
def box(name, body, full=None):
    body = body if full is None else struct.pack('>I', full) + body
    return struct.pack('>I', len(body) + 8) + name + body
def heic(exif):
    # The boxes of a HEIC with a picture item, and an EXIF item when exif is not empty.
    head = box(b'ftyp', b'heic' + bytes(4) + b'mif1heic')
    parts = [bytes(16)] + ([struct.pack('>I', 6) + b'Exif\0\0' + exif] if exif else [])
    kinds = [b'hvc1', b'Exif']
    infos = b''.join(box(b'infe', struct.pack('>HH', n + 1, 0) + kinds[n] + b'\0', 2 << 24) for n in range(len(parts)))
    def meta(start):
        places = b''
        for n, part in enumerate(parts):
            places += struct.pack('>HHHII', n + 1, 0, 1, start, len(part))
            start += len(part)
        return box(b'meta', box(b'hdlr', bytes(4) + b'pict' + bytes(13), 0) + box(b'pitm', struct.pack('>H', 1), 0) +
                   box(b'iinf', struct.pack('>H', len(parts)) + infos, 0) +
                   box(b'iloc', b'\x44\0' + struct.pack('>H', len(parts)) + places, 0) +
                   box(b'iprp', box(b'ipco', box(b'ispe', struct.pack('>II', 8, 8), 0)) +
                       box(b'ipma', struct.pack('>IHBB', 1, 1, 1, 1), 0)), 0)
    return head + meta(len(head) + len(meta(0)) + 8) + box(b'mdat', b''.join(parts))
def profile():
    # A colour profile with one curve.
    curve = b'curv' + bytes(4) + struct.pack('>IH', 1, 256) + bytes(2)
    body = b'\0' * 4 + b'test' + bytes(4) + b'mntrRGB XYZ ' + bytes(12) + b'acsp' + bytes(88)
    body += struct.pack('>I', 1) + b'rTRC' + struct.pack('>II', 144, len(curve)) + curve
    return chunk(b'iCCP', b'test\0\0' + zlib.compress(struct.pack('>I', len(body)) + body[4:]))
if kind in ('png', 'compressed', 'clean'):
    tag = b'' if kind == 'clean' else chunk(b'zTXt', b'Comment\0\0' + zlib.compress(value.encode())) if kind == 'compressed' else chunk(b'tEXt', b'Comment\0' + value.encode())
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) + tag + chunk(b'IDAT', zlib.compress(bytes(4))) + chunk(b'IEND', b'')
elif kind == 'tiff':
    data = tiff()
elif kind in ('artist', 'gps', 'comment'):
    body = value.encode() if kind == 'comment' else b'Exif\0\0' + tiff(kind == 'gps')
    data = b'\xff\xd8\xff' + (b'\xfe' if kind == 'comment' else b'\xe1') + struct.pack('>H', len(body) + 2) + body + b'\xff\xda\0\x08\x01\x01\0\0?\0\xff\xd9'
elif kind == 'heic':
    data = heic(tiff())
elif kind == 'clean-heic':
    data = heic(b'')
elif kind == 'xmp':
    data = jpeg(b'\xe1', b'http://ns.adobe.com/xap/1.0/\0' + xmp(items('dc:creator', [value])))
elif kind == 'iptc':
    record = b'\x1c\x02\x50' + struct.pack('>H', len(value)) + value.encode()
    data = jpeg(b'\xed', b'Photoshop 3.0\x008BIM\x04\x04\0\0' + struct.pack('>I', len(record)) + record + bytes(len(record) % 2))
elif kind == 'shown':
    # The position of the place that a picture shows, in the IPTC Extension's XMP.
    place = '<rdf:Bag><rdf:li rdf:parseType="Resource"><e:GPSLatitude>1,2.0N</e:GPSLatitude></rdf:li></rdf:Bag>'
    data = png(packed(xmp('<i:LocationShown xmlns:e="http://ns.adobe.com/exif/1.0/">' + place + '</i:LocationShown>',
                          'i', 'http://iptc.org/std/Iptc4xmpExt/2008-02-29/')))
elif kind == 'speed':
    data = png(packed(xmp('<x:ISOSpeedLatitudeyyy>100</x:ISOSpeedLatitudeyyy>', 'x', 'http://cipa.jp/exif/1.0/')))
elif kind == 'list':
    data = png(packed(xmp(items('dc:subject', value.split('|')))))
elif kind == 'many':
    data = png(packed(xmp(items('dc:subject', ['fine'] * 1000 + [value]))))
elif kind == 'field':
    data = png(packed(xmp(f'<{value}:Build>7</{value}:Build>', value, 'urn:example')))
elif kind == 'unnamed':
    data = png(chunk(b'eXIf', tiff(tag=51000)))
elif kind == 'picture':
    data = png(profile(), palette=chunk(b'PLTE', bytes(3)))
elif kind == 'late-text':
    data = png(after=chunk(b'tEXt', b'Comment\0' + value.encode()))
elif kind == 'chunk':
    data = png(chunk(b'prVW', zlib.compress(value.encode())))
elif kind == 'png-tail':
    data = png() + zlib.compress(value.encode())
elif kind == 'jpeg-tail':
    data = jpeg(b'\xfe', b'fine') + zlib.compress(value.encode())
elif kind == 'gif':
    data = b'GIF89a\1\0\1\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\1\0\1\0\0\2\2D\1\0;' + zlib.compress(value.encode())
elif kind == 'after-text':
    data = b'a line of a long script\n' * 3000 + jpeg(b'\xfe', b'fine')
elif kind == 'after-mark':
    data = b'\xff\xfe' + jpeg(b'\xfe', b'fine')
elif kind == 'postscript':
    data = b'%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 1 1\n%%EOF\n'
elif kind == 'utf16':
    data = ('<svg><image href="data:image/png;base64,' + 'A' * 40 + '"/></svg>\n').encode('utf-16-le')
elif kind in ('pdf', 'text-pdf', 'late-pdf', 'marked-pdf'):
    data = {'pdf': b'%PDF-1.4\n%' + bytes([255]) + b'\n', 'text-pdf': b'%PDF-1.4\n', 'late-pdf': b'fine\n%PDF-1.4\n',
            'marked-pdf': b'\xef\xbb\xbf%PDF-1.4\n'}[kind]
    offsets = [0]
    for number, body in enumerate(('<< /Type /Catalog /Pages 3 0 R >>', '<< /Author (' + value + ') >>', '<< /Type /Pages /Count 0 /Kids [] >>'), 1):
        offsets.append(len(data))
        data += f'{number} 0 obj\n{body}\nendobj\n'.encode()
    xref = len(data)
    data += b'xref\n0 4\n0000000000 65535 f \n'
    data += ''.join(f'{offset:010d} 00000 n \n' for offset in offsets[1:]).encode()
    data += f'trailer\n<< /Size 4 /Root 1 0 R /Info 2 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()
else:
    data = bytes([255, 0, 1, 2])
open(path, 'wb').write(data)
PYFIX
fixture_number=0
fixture() {
  fixture_number=$((fixture_number + 1))
  on "details-$fixture_number" && python3 -I "$WORK/details.py" "$1" "$2" "$pub/handoff/details.bin" &&
    g add handoff/details.bin && commit "a file"
}
for kind in png compressed artist comment tiff pdf heic xmp iptc; do
  fixture "$kind" secretproject || exit 1
  check "hidden details in $kind refuse by field" 1 "handoff/details.bin: metadata " push
done
fixture gps fine || exit 1
check "a GPS position refuses by field" 1 "GPS" push
fixture compressed otherproject || exit 1
check "a projects folder in metadata refuses" 1 "folder name" push
fixture compressed FLAGME || exit 1
check "the reader judges compressed metadata" 1 "it names a private thing" push
fixture clean fine || exit 1
check "a clean image passes" 0 "" push
truth "the reader gets a metadata section" grep -qF '=== metadata handoff/details.bin' "$WORK/reader-last"
truth "disk properties stay out of the section" not_read 'System:File'
for value in '/Users/sample/private' 'C:\Users\sample\private'; do
  fixture compressed "$value" || exit 1
  check "home paths on each platform refuse" 1 "local path" push
done
# shellcheck disable=SC2088  # the tilde is the text of the value.
for value in 'C:\Documents and Settings\sample\private' '/Volumes/sample/private' '/private/sample/file' \
  '/var/folders/sample/file' '/tmp/sample/file' '~/sample/file'; do
  fixture compressed "$value" || exit 1
  check "the local path $value refuses" 1 "local path" push
done
for kind in clean-heic picture; do
  fixture "$kind" fine || exit 1
  check "the picture's own data and colour tables pass ($kind)" 0 "" push
done
truth "the reader is told of the metadata sections" grep -qF 'in a section "=== metadata" for each of 1 binary file(s)' "$WORK/reader-last"
fixture late-text fine || exit 1
check "a text chunk after the picture, which the tool warns of and reads, passes" 0 "" push
fixture speed fine || exit 1
check "an exposure tag with Latitude in its name is no position" 0 "" push
fixture shown fine || exit 1
check "a position in a field of another name refuses" 1 "LocationShownGPSLatitude: holds a GPS position" push
fixture list 'fine|C:\Users\sample\private' || exit 1
check "each value of a list is checked as its own text" 1 "holds a local path" push
fixture unnamed "$(printf 'x%.0s' $(seq 70))"'/Users/sample/private' || exit 1
check "a long value is read whole" 1 "holds a local path" push
truth "a field that the tool has no name for refuses" grep -qF 'is a field that exiftool does not know' "$WORK/out"
fixture compressed "$(printf 'fine\001words')" || exit 1
check "a value given as raw bytes refuses" 1 "metadata PNG:Comment: holds data that no check reads" push
fixture field secretproject || exit 1
check "a keyword in a field's name refuses" 1 "holds a match of 'secretproject'" push
fixture compressed "data:image/png;base64,$(printf 'A%.0s' $(seq 40))" || exit 1
check "a file embedded in a field refuses" 1 "metadata PNG:Comment: embeds a file" push
fixture many fine || exit 1
check "a list that the tool cuts short refuses by its warning" 1 "metadata ExifTool:Warning: exiftool could not read all" push
fixture png-tail fine || exit 1
check "data after a PNG's end refuses" 1 "metadata ExifTool:Warning: exiftool could not read all" push
fixture jpeg-tail fine || exit 1
check "data after a JPEG's end refuses" 1 "metadata File:Trailer: holds data that no check reads" push
fixture chunk fine || exit 1
check "a PNG's private chunk refuses" 1 "metadata PNG:prVW: is a chunk that no check reads" push
for kind in unknown gif after-text after-mark; do
  fixture "$kind" fine || exit 1
  check "a kind of file that can hold unread data refuses ($kind)" 1 "metadata File:MIMEType: a file of this kind" push
done
for kind in pdf text-pdf late-pdf marked-pdf; do
  fixture "$kind" fine || exit 1
  check "a clean PDF refuses ($kind)" 1 "is a PDF, which is never published" push
done
fixture text-pdf secretproject || exit 1
check "a PDF of plain text has its details read" 1 "metadata PDF:Author" push
fixture postscript fine || exit 1
check "a clean PostScript file refuses" 1 "is a PostScript file, which is never published" push
on details-named && put handoff/about.md 'Its first line is %PDF-1.7, or %!PS-Adobe-3.0.' && commit "a note" || exit 1
check "a text that names the first line of a PDF in a sentence passes" 0 "" push
# A path that is not UTF-8: made in the index, since a Mac's disk refuses the name.
odd_path() {
  local blob tree
  fixture clean fine || return 9
  blob=$(g rev-parse HEAD:handoff/details.bin)
  printf '100644 %s\thandoff/caf\351.png\n' "$blob" | g update-index --index-info || return 9
  tree=$(g write-tree) && g reset -q || return 9
  g push -q origin "$(g commit-tree "$tree" -p main -m "a file"):refs/heads/details-odd-path"
}
check "a binary file whose path is not UTF-8 passes" 0 "" odd_path
truth "and its section has the path escaped" grep -qF '=== metadata handoff/caf\udce9.png' "$WORK/reader-last"
# A file embedded in a text: the payload is made here, so no file holds one.
payload=$(printf 'A%.0s' $(seq 40))
embeds() {
  on "embeds-$1" && printf '<svg>\n<image href="data:image/png%s,%s"/>\n</svg>\n' "$2" "$3" >"$pub/handoff/drawing.svg" &&
    g add handoff/drawing.svg && commit "a drawing"
}
embeds plain ';base64' "$payload" || exit 1
check "a picture embedded in an SVG refuses by line" 1 "handoff/drawing.svg:2: embeds a file" push
truth "  and the refusal does not print the payload" sh -c '! grep -qF "$2" "$1"' sh "$WORK/out" "$payload"
embeds case ';BASE64' "$payload" || exit 1
check "  and with the word in capitals" 1 "handoff/drawing.svg:2: embeds a file" push
embeds reference "$(printf '&#%s;base64' 59)" "$payload" || exit 1
check "  and with a character reference in it" 1 "handoff/drawing.svg:2: embeds a file" push
fixture utf16 fine || exit 1
check "  and in UTF-16" 1 "handoff/details.bin:1: embeds a file" push
embeds named ';base64' ' as a text names it' && put handoff/plain.svg '<svg><title>fine</title></svg>' && commit "a plain drawing" || exit 1
check "a plain SVG and a text that only names the encoding pass" 0 "" push
fixture compressed secretproject || exit 1
printf 'handoff/details.bin\tsecretproject\n' >>"$home/allowed.txt"
check "an allowed metadata value passes" 0 "" push
printf 'README.md\tJane Secretproject\n' >"$home/allowed.txt"
# Identity seams replace only the runtime lookup in a copy under test.
cat >"$WORK/seam.py" <<'PYSEAM'
import sys
s = open(sys.argv[1]).read().replace('getpass.getuser()', sys.argv[3]).replace('socket.gethostname()', sys.argv[4])
open(sys.argv[2], 'w').write(s)
PYSEAM
python3 -I "$WORK/seam.py" "$GATE" "$WORK/identity-gate.py" '"fixtureaccount"' '"fixturehost.local"'
python3 -I "$WORK/seam.py" "$GATE" "$WORK/generic-gate.py" '"abc"' '"localhost"'
cp "$pub/bin/privacy-gate.py" "$WORK/original-gate.py"
for name in fixtureaccount fixturehost; do
  fixture compressed "$name" || exit 1
  cp "$WORK/identity-gate.py" "$pub/bin/privacy-gate.py"
  check "runtime identity $name refuses" 1 "machine identity" push
done
fixture compressed 'abc on localhost' || exit 1
cp "$WORK/generic-gate.py" "$pub/bin/privacy-gate.py"
check "a short account name and a generic host name are no identity" 0 "" push
cp "$WORK/original-gate.py" "$pub/bin/privacy-gate.py"
truth "the gate under test is back after the identity cases" cmp -s "$GATE" "$pub/bin/privacy-gate.py"
fixture clean fine && printf 'fine words\n' >"$pub/handoff/words.txt" && g add handoff/words.txt && commit "words" || exit 1
check "a small part size splits the reader's content" 0 "" env PRIVACY_GATE_CHUNK_BYTES=1 git -C "$pub" push -q origin HEAD:refs/heads/details-parts
truth "a metadata section starts a part of its own" sh -c 'grep -qF "=== metadata " "$1" && ! grep -qF "diff --git " "$1"' sh "$WORK/reader-last"
fixture compressed '/home/sample/private' || exit 1
check "a local home path refuses" 1 "local path" push
# Shadow only ExifTool: all other tools remain available.
mkdir "$WORK/tool-bin"
cat >"$WORK/tool-bin/exiftool" <<'TOOL'
#!/bin/sh
if [ "$*" = '-j -G1:4 -a -u -ee -api LimitLongValues=0 -all -Trailer -' ]; then
  printf '[{"PNG:Comment":"secretproject"}]'
else
  printf '[{}]'
fi
TOOL
chmod +x "$WORK/tool-bin/exiftool"
check "every metadata extraction option is present" 1 "metadata PNG:Comment" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-options
printf '#!/bin/sh\nprintf "%%s" "[{\\"IFD1:ThumbnailImage\\":\\"(Binary data 900 bytes, use -b option to extract)\\"}]"\n' >"$WORK/tool-bin/exiftool"
check "a value that the tool names and does not give refuses by field" 1 "metadata IFD1:ThumbnailImage: holds data that no check reads" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-preview
truth "  and the refusal does not print the value, which a file can fill with anything" sh -c '! grep -qF "900 bytes" "$1"' sh "$WORK/out"
printf '#!/bin/sh\nprintf "%%s" "[{\\"XMP-dc:Creator\\":[\\"fine\\",\\"%s\\"]}]"\n' "$(printf 'secr\303\251tproject')" >"$WORK/tool-bin/exiftool"
printf '%s\n' "$(printf 'secr\303\251tproject')" >>"$home/keywords.txt"
check "a keyword with an accent in a list of values refuses" 1 "metadata XMP-dc:Creator" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-list
printf '#!/bin/sh\necho [{}]\nexit 7\n' >"$WORK/tool-bin/exiftool"
chmod +x "$WORK/tool-bin/exiftool"
check "a failed tool refuses" 1 "exiftool" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-tool
printf '#!/bin/sh\nprintf invalid\n' >"$WORK/tool-bin/exiftool"
check "invalid tool JSON refuses" 1 "could not be checked" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-json
printf '#!/bin/sh\nprintf "[{},{}]"\n' >"$WORK/tool-bin/exiftool"
check "tool JSON of another shape refuses" 1 "expected one JSON object" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-shape
truth "  and a tool that is there is not to be installed" sh -c '! grep -qF "brew install" "$1"' sh "$WORK/out"
printf '#!/bin/sh\nprintf "%%s" "[{\\"File:MIMEType\\":\\"image/png\\",\\"PNG:Error\\":\\"fine\\"}]"\n' >"$WORK/tool-bin/exiftool"
check "an error field refuses" 1 "metadata error" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-error
printf '#!/bin/sh\nprintf "%%2000000d" 1\n: >"%s"\n' "$WORK/tool-went-on" >"$WORK/tool-bin/exiftool"
check "an answer longer than a check can read refuses" 1 "holds more hidden details than a check can read" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-long
truth "  and the tool is ended there" [ ! -e "$WORK/tool-went-on" ]
printf '#!/bin/sh\nsleep 5\nprintf "%%s" "[{\\"File:MIMEType\\":\\"image/png\\"}]"\n' >"$WORK/tool-bin/exiftool"
sed 's/timeout=60/timeout=1/' "$GATE" >"$pub/bin/privacy-gate.py"
check "a tool that gives no answer in its time refuses" 1 "timed out after 1 seconds" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-slow
cp "$WORK/original-gate.py" "$pub/bin/privacy-gate.py"
printf '#!/bin/sh\nexit 7\n' >"$WORK/tool-bin/exiftool"
fixture text-pdf fine || exit 1
check "a PDF that the tool cannot read is refused as a PDF" 1 "is a PDF, which is never published" env PATH="$WORK/tool-bin:$PATH" git -C "$pub" push -q origin HEAD:refs/heads/details-pdf
fixture clean fine || exit 1
# A PATH with the needed executables, but no ExifTool.
mkdir "$WORK/no-exiftool"
for tool in git python3 sh cat grep; do
  ln -s "$(command -v "$tool")" "$WORK/no-exiftool/$tool"
done
case "$GATE" in /*) direct_gate=$GATE ;; *) direct_gate="$PWD/$GATE" ;; esac
direct_details() {
  printf 'refs/heads/check %s refs/heads/check %040d\n' "$(g rev-parse HEAD)" 0 |
    (cd "$pub" && PATH="$WORK/no-exiftool" python3 -I "$direct_gate" push origin "$remote")
}
export PRIVACY_GATE_HOME="$home" PRIVACY_GATE_READER="sh $WORK/reader.sh"
check "a missing tool refuses with setup status" 2 "exiftool" direct_details
truth "the missing tool explains both installs" grep -qF 'libimage-exiftool-perl' "$WORK/out"
on details-text && put handoff/text.txt fine && commit "text" || exit 1
check "text alone needs no metadata tool" 0 "" direct_details
unset PRIVACY_GATE_HOME PRIVACY_GATE_READER
# End hidden details cases; leave the existing call-count assertions unchanged.
rm -f "$WORK/reader-calls" "$WORK/reader-last" "$WORK/reader-all"

# -- a clean push --
on clean && put handoff/b.txt "fine words" && commit "add b"
check "a clean push passes, after a clean verdict" 0 "" push
truth "  and it reached the remote" on_remote clean
truth "  and the reader was asked once" calls_are 1
truth "  and the reader read the commit's message" grep -qF "add b" "$WORK/reader-last"
truth "  and the commit's patch" grep -qF "+fine words" "$WORK/reader-last"
truth "  and who made it" grep -qF "Author: t <t@example.com>" "$WORK/reader-last"
truth "  and was told the public identity is expected" grep -qF "Pub Lisher <1+secretproject@users.noreply.example>" "$WORK/reader-last"
truth "  but not what the remote already had" not_read "+a plugin"
on again && put handoff/c.txt "more fine words" && commit "add c"
check "a dry-run push is gated too" 0 "" dry
truth "  and asks a read" calls_are 2
check "the same content again asks no new read" 0 "" dry
truth "  (the approval is keyed by the content's digest)" calls_are 2
# a push with no new commit and no new tag still publishes the name of each
# ref it writes, so the reader reads that name.
n=$(calls)
check "a push of commits the remote already has passes, after a clean verdict" 0 "" g push -q origin "clean:refs/heads/clean-copy"
truth "  (one read)" calls_are $((n + 1))
truth "  and the reader read the name of the ref it writes" grep -qF "clean-copy" "$WORK/reader-last"
truth "  but not the commits the remote has" not_read "+fine words"
n=$(calls)
check "a branch deletion passes" 0 "" g push -q origin ":refs/heads/clean-copy"
truth "  without a read" calls_are "$n"

# -- the path check: every file of every new commit is on the list --
on offlist && put notes/n.md "private notes" && commit "notes"
n=$(calls)
check "a file off the published list refuses the push" 1 "notes/n.md" push
truth "  and the push did not reach the remote" not_on_remote offlist
truth "  and no read was asked" calls_are "$n"
on history && put notes/x.md "private" && commit "add x" && g rm -q notes/x.md && commit "drop x"
check "a file off the list in an earlier commit refuses, though the tip has dropped it" 1 "notes/x.md" push
on declared && put docs/new.md "a new public doc" && printf 'docs/new.md\n' >>"$pub/release/published-paths.txt" && g add release/published-paths.txt && commit "a new public doc"
check "a new file put on the list in its own commit passes" 0 "" push
on nolist && g rm -q release/published-paths.txt && commit "no list"
check "a new commit with no published list refuses the push" 1 "no published list" push
on tagged && put notes/t.md "x" && commit "tagged" && g tag t1
check "a tag on a commit with a file off the list refuses" 1 "notes/t.md" g push -q origin refs/tags/t1

# -- the keyword scan: each new commit's files, paths and messages --
on word && put README.md "see secretproject here" && commit "readme"
n=$(calls)
check "a keyword in a listed file refuses the push" 1 "README.md:1" push
truth "  and no read was asked" calls_are "$n"
on upper && put README.md "see SECRETPROJECT here" && commit "readme"
check "  in another letter case too" 1 "README.md:1" push
on earlier && put handoff/e.txt "secretproject" && commit "e" && put handoff/e.txt "clean now" && commit "clean e"
check "a keyword in an earlier commit's file refuses, though the tip is clean" 1 "handoff/e.txt" push
on pathword && put handoff/secretproject.md "x" && commit "a file"
check "a keyword in a file's path refuses" 1 "handoff/secretproject.md" push
on message && put handoff/m.txt "fine" && commit "this closes ticket-42"
check "a keyword in a commit message refuses the push" 1 "commit message" push
on folder && put README.md "made for otherproject" && commit "readme"
check "the name of a folder in the projects folder refuses the push" 1 "otherproject" push
mkdir "$projects/newproject" || exit 1
on newfolder && put README.md "made for newproject" && commit "readme"
check "a folder made after the setup is a keyword at the next run" 1 "newproject" push
on common && put README.md "a commonword and otherproject-tools" && commit "readme"
check "a not-a-keyword folder name, and a folder name inside a longer name, pass" 0 "" push
on allowed && put README.md "by Jane Secretproject" && commit "readme"
check "an allowed hit passes" 0 "" push
on allowed2 && put README.md "by Jane Secretproject and secretproject" && commit "readme"
check "  but excuses only its own text on the line" 1 "README.md:1" push
on elsewhere && put handoff/j.txt "by Jane Secretproject" && commit "j"
check "  and only in the file it names" 1 "handoff/j.txt" push
on sameblob && put README.md "by Jane Secretproject" && put handoff/j2.txt "by Jane Secretproject" && commit "same text, two files"
check "  even when the file it names holds the same bytes in the same push" 1 "handoff/j2.txt" push
on nested && put handoff/README.md "by Jane Secretproject" && commit "nested readme"
check "  and not in a file whose path only holds the path it names" 1 "handoff/README.md:1" push
truth "  and the push did not reach the remote" not_on_remote nested
# the same, with a path that starts with the path of the entry: an allowed text
# excuses a keyword in the file whose path the entry names, and in no file whose
# path starts with it.
printf 'README.md\tJane Secretproject\nhandoff/b.txt\tby Jane Secretproject\n' >"$home/allowed.txt"
on bown && put handoff/b.txt "by Jane Secretproject" && commit "b"
check "an allowed hit passes in the file whose path its entry names" 0 "" push
on blonger && put handoff/b.txt.old "by Jane Secretproject" && commit "b old"
check "  but not in a file whose path starts with the path it names" 1 "handoff/b.txt.old:1" push
truth "  and the push did not reach the remote" not_on_remote blonger
# the same, with a folder as the path of the entry: an entry names one path, so a
# folder excuses no file under it, at the start of the file's path or inside it.
printf 'README.md\tJane Secretproject\nhandoff\tby Jane Secretproject\nsub\tby Jane Secretproject\n' >"$home/allowed.txt"
on dirtop && put handoff/x.txt "by Jane Secretproject" && commit "x"
check "an allowed hit is not excused in a file under a folder that is the path its entry names" 1 "handoff/x.txt:1" push
truth "  and the push did not reach the remote" not_on_remote dirtop
on dirin && put handoff/sub/z.txt "by Jane Secretproject" && commit "z"
check "  nor in a file under a folder of that name inside the file's path" 1 "handoff/sub/z.txt:1" push
truth "  and the push did not reach the remote" not_on_remote dirin
printf 'README.md\tJane Secretproject\n' >"$home/allowed.txt"

# -- what else a push publishes: who made each commit, an annotated tag (its
# tagger and message), and the names of the refs it writes --
not_tag() { ! git -C "$remote" rev-parse -q --verify "refs/tags/$1" >/dev/null; }
on author && put handoff/au.txt "fine" && GIT_AUTHOR_EMAIL=jane@secretproject.org g commit -q -m "au"
check "a keyword in a commit's author refuses the push" 1 "author" push
on committer && put handoff/co.txt "fine" && GIT_COMMITTER_NAME="Jane Otherproject" g commit -q -m "co"
check "a folder name in a commit's committer refuses the push" 1 "committer" push
on ident && put handoff/id.txt "fine" && GIT_AUTHOR_NAME="Pub Lisher" GIT_AUTHOR_EMAIL="1+secretproject@users.noreply.example" \
  GIT_COMMITTER_NAME="Pub Lisher" GIT_COMMITTER_EMAIL="1+secretproject@users.noreply.example" g commit -q -m "id"
check "the public identity that gate.conf names passes, though it holds a keyword" 0 "" push
on main && g tag -a v1 -m "release for secretproject" main
check "a keyword in an annotated tag's message refuses, though its commit is on the remote" 1 "tag v1" g push -q origin refs/tags/v1
truth "  and the tag did not reach the remote" not_tag v1
GIT_COMMITTER_NAME="Jane Otherproject" g tag -a v2 -m "a release" main
check "a folder name in an annotated tag's tagger refuses" 1 "tagger" g push -q origin refs/tags/v2
n=$(calls)
g tag -a v3 -m "a clean release" main
check "a clean annotated tag on a commit the remote has passes, after a read" 0 "" g push -q origin refs/tags/v3
truth "  (one read)" calls_are $((n + 1))
truth "  and the reader read the tag's message" grep -qF "a clean release" "$WORK/reader-last"
g tag -a v4 -m "FLAGME" main
check "the reader's findings on a tag's message refuse it" 1 "it names a private thing" g push -q origin refs/tags/v4
g tag -a secretproject-v5 -m "a release" main
check "a keyword in an annotated tag's own name refuses, though it is pushed under a clean ref name" 1 "the name of tag secretproject-v5" g push -q origin refs/tags/secretproject-v5:refs/tags/v5
# only commits (and tags of commits) are published: a tree or a blob carries
# files that no path check, scan or read would see.
tree=$(printf '100644 blob %s\tnotes-private.md\n' "$(printf 'notes\n' | g hash-object -w --stdin)" | g mktree)
g tag -a treetag -m "a tree" "$tree"
check "an annotated tag of a tree refuses" 1 "not a commit" g push -q origin refs/tags/treetag
truth "  and the tag did not reach the remote" not_tag treetag
check "a ref set to a tree refuses" 1 "not a commit" g push -q origin "$tree:refs/tags/rawtree"
truth "  and the ref did not reach the remote" not_tag rawtree
check "a ref set to a blob refuses" 1 "not a commit" g push -q origin "$(printf 'x\n' | g hash-object -w --stdin):refs/tags/rawblob"
on secretproject-fix && put handoff/rn.txt "fine" && commit "rn"
check "a keyword in a pushed ref's name refuses" 1 "refs/heads/secretproject-fix" push
check "  even when the ref carries no new commit" 1 "refs/heads/secretproject-copy" g push -q origin main:refs/heads/secretproject-copy
on attrs && printf '.gitattributes\n' >>"$pub/release/published-paths.txt" && g add release/published-paths.txt &&
  put .gitattributes "handoff/*.md -diff" && put handoff/n.md "a note the reader must see" && commit "notes"
check "a listed file that .gitattributes marks -diff passes" 0 "" push
truth "  and the reader still read its text" grep -qF "a note the reader must see" "$WORK/reader-last"
on nulbyte && printf 'a note with a NUL byte\0 in it\n' >"$pub/handoff/nul.txt" && g add handoff/nul.txt && commit "nul"
check "a listed file with a NUL byte refuses, and the refusal says what to do" 1 "the file is not UTF-8 text, or holds a NUL byte. publish a PNG, a JPEG or text in UTF-8 in its place" push
truth "  and the push did not reach the remote" not_on_remote nulbyte
on nulword && printf 'secretproject\0\n' >"$pub/handoff/nul2.txt" && g add handoff/nul2.txt && commit "nul2"
check "  and a keyword in it is named beside the refusal" 1 "handoff/nul2.txt:1: holds a match of 'secretproject'" push
on main    # the next case starts from the tree that is checked out.

# -- the reader's verdict --
# a new root commit (an orphan branch): its patch reaches the reader, even
# when the user's config hides a root commit's patch from git log.
g config log.showRoot false && g checkout -q --orphan rooted && put handoff/root.txt "FLAGME" && commit "a new root" || exit 1
check "a new root commit's patch reaches the reader, whatever log.showRoot says" 1 "it names a private thing" push
truth "  and it did not reach the remote" not_on_remote rooted
g config --unset log.showRoot || exit 1
on flagged && put handoff/f.txt "FLAGME" && commit "f"
check "the reader's findings refuse the push" 1 "it names a private thing" push
n=$(calls)
check "  and nothing was approved: the next try asks again" 1 "" push
truth "  (one more read)" calls_are $((n + 1))
on readerkey && put handoff/rk.txt "approved by one reader" && commit "rk"
check "content one reader approved passes" 0 "" dry
printf '#!/bin/sh\ncat >/dev/null\necho "a second opinion"\necho "VERDICT: FINDINGS"\n' >"$WORK/reader2.sh"
g config privacy-gate.reader "sh $WORK/reader2.sh"
check "  but another reader reads it again (an approval is its reader's)" 1 "a second opinion" dry
g config privacy-gate.reader "sh $WORK/reader.sh"
on garbled && put handoff/g.txt "GARBLE" && commit "g"
check "a reader answer with no verdict line refuses the push" 1 "no verdict" push
on failed && put handoff/h.txt "FAILME" && commit "h"
check "a reader that fails refuses the push" 1 "reader" push
on slow && put handoff/s.txt "SLOWME" && commit "s"
check "a reader with no answer in time refuses the push" 1 "no answer in 1 s" env PRIVACY_GATE_TIMEOUT=1 git -C "$pub" push -q origin HEAD:refs/heads/slow
on chunks && put handoff/big-a.txt "$(printf 'one %.0s' $(seq 200))" && put handoff/big-b.txt "$(printf 'two %.0s' $(seq 200))" && commit "two big files"
n=$(calls)
check "content over the part size is read in parts" 0 "" env PRIVACY_GATE_CHUNK_BYTES=1200 git -C "$pub" push -q origin HEAD:refs/heads/chunks
truth "  (more than one read)" calls_at_least $((n + 2))
on chunks2 && put handoff/big-c.txt "$(printf 'one %.0s' $(seq 200))" && put handoff/big-d.txt "$(printf 'two %.0s' $(seq 200)) FLAGME" && commit "two big files"
check "  and one part's findings refuse it" 1 "it names a private thing" env PRIVACY_GATE_CHUNK_BYTES=1200 git -C "$pub" push -q origin HEAD:refs/heads/chunks2

# -- the gate's setup: it refuses when it cannot check --
on nohome && put handoff/k.txt "fine" && commit "k"
g config --unset privacy-gate.home
check "no gate home refuses the push" 1 "privacy-gate.home" push
g config privacy-gate.home "$home"
grep -v '^projects ' "$home/gate.conf" >"$WORK/conf" && mv "$WORK/conf" "$home/gate.conf"
check "a gate home that names no projects folder refuses the push" 1 "names no projects setting" push
conf
rm "$home/keywords.txt"
check "a missing keyword list refuses the push" 1 "keywords.txt" push
printf '# keywords\nsecretproject\nticket-[0-9]+\n' >"$home/keywords.txt"
check "  and with the setup restored the same push passes" 0 "" push

# -- the commit check: each staged added or changed file is on the staged list --
cm="$WORK/cm"
git init -q -b main "$cm" || exit 1
c() { git -C "$cm" "$@"; }
c config user.email t@example.com && c config user.name t || exit 1
mkdir -p "$cm/bin" "$cm/release" "$cm/handoff" || exit 1
cp "$GATE" "$cm/bin/privacy-gate.py" && cp -R "$HOOKS" "$cm/git-hooks" || exit 1
printf 'release/published-paths.txt\nREADME.md\nhandoff/\nbin/privacy-gate.py\ngit-hooks/\n' >"$cm/release/published-paths.txt"
printf 'a plugin\n' >"$cm/README.md"
printf 'a\n' >"$cm/handoff/a.txt"
c add -A && c commit -q -m "start" && c config core.hooksPath git-hooks || exit 1
cput() { mkdir -p "$cm/$(dirname "$1")" && printf '%s\n' "$2" >"$cm/$1" && c add -- "$1"; }
ccommit() { c commit -q -m "$1"; }
creset() { c reset -q --hard && c clean -q -fdx; }
cput notes/n.md "private notes"
check "a commit that adds a file off the published list is refused" 1 "notes/n.md" ccommit "notes"
check "  and the commit is not made" 0 "start" c log -1 --format=%s
creset
cput handoff/b.txt "fine"
check "a commit of listed files passes, with no gate home set" 0 "" ccommit "add b"
cput docs/new.md "a new public doc"
printf 'docs/new.md\n' >>"$cm/release/published-paths.txt" && c add release/published-paths.txt
check "a commit that puts a new file on the list in the same commit passes" 0 "" ccommit "a new public doc"
cput notes/m.md "private"
printf 'notes/m.md\n' >>"$cm/release/published-paths.txt"
check "a file on the list only in the working tree, not staged, is refused" 1 "notes/m.md" ccommit "m"
creset
c mv handoff/b.txt notes-b.txt
check "a rename of a listed file to a path off the list is refused" 1 "notes-b.txt" ccommit "move b"
creset
c rm -q handoff/b.txt
check "a commit that only deletes a file passes" 0 "" ccommit "drop b"
c rm -q --cached release/published-paths.txt
check "a commit with no published list staged is refused" 1 "no published list" ccommit "no list"
creset
# a merge commit runs pre-merge-commit, not pre-commit
c checkout -q -b side && cput notes/side.md "private side notes" && c commit -q --no-verify -m "side notes" && c checkout -q main || exit 1
before=$(c rev-parse HEAD)
check "a merge that brings in a file off the published list is refused" 1 "notes/side.md" c merge -q --no-ff --no-edit side
check "  and the merge commit is not made" 0 "drop b" c log -1 --format=%s
c merge --abort 2>/dev/null; c reset -q --hard "$before" && c clean -q -fdx || exit 1
c checkout -q -b side2 main && cput handoff/c.txt "fine" && c commit -q -m "add c" && c checkout -q main || exit 1
check "a merge of listed files passes" 0 "" c merge -q --no-ff --no-edit side2
check "  and the merge commit is made" 0 "Merge branch" c log -1 --format=%s

# -- the text mode: a text bound for the public repo --
txt="$WORK/body.md"
text() { PRIVACY_GATE_HOME="$home" PRIVACY_GATE_READER="sh $WORK/reader.sh" python3 -I "$GATE" text "$@"; }
printf 'a fine pull request body\n' >"$txt"
n=$(calls)
check "a clean text passes, after a clean verdict" 0 "" text "$txt"
truth "  and the reader read it" grep -qF "a fine pull request body" "$WORK/reader-last"
check "the same text again asks no new read" 0 "" text "$txt"
truth "  (one read in all)" calls_are $((n + 1))
printf 'about secretproject\n' >"$txt"
check "a keyword in a text refuses it" 1 "secretproject" text "$txt"
printf 'for otherproject\n' >"$txt"
check "a folder name in a text refuses it" 1 "otherproject" text "$txt"
printf 'FLAGME\n' >"$txt"
check "the reader's findings refuse a text" 1 "it names a private thing" text "$txt"
printf 'FLAGME\n' | iconv -f UTF-8 -t UTF-16LE >"$txt"
check "  and on a UTF-16 text: the reader reads it without its NUL bytes" 1 "it names a private thing" text "$txt"
printf 'a fine body\n' >"$txt"
# an empty command-scope value overrides every config scope, including worktrees.
check "a text with no gate home is refused, as a setup error" 2 "gate home" env -u PRIVACY_GATE_HOME -u GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=privacy-gate.home GIT_CONFIG_VALUE_0= PRIVACY_GATE_READER="sh $WORK/reader.sh" python3 -I "$GATE" text "$txt"
check "a text that cannot be read is refused, as a setup error" 2 "cannot be read" text "$WORK/no-such-file"
check "a text mode call with no text is a usage error" 2 "usage" text

# -- a keyword written with character references: each line that the gate
# scans (of a file, of a commit's message, of an annotated tag's message, of
# a text) is matched twice, as it is spelled and with its references decoded
# (a hyphen written as a decimal reference is a hyphen in an SVG, in HTML and
# in Markdown), so a keyword spelled that way is found. a hit that only the
# decoded text gives says so. a reference to an invisible character, or to no
# character, is no hit. each decimal reference is built with printf, so that
# no line of this file holds one --
decoded=' (character references decoded)'
hyphen=$(printf '&#%s;' 45)
hexhyphen=$(printf '&#x%s;' 2D)
nbsp=$(printf '&#%s;' 160)
# noted_hit <start> <a reading's note, or ""> <command...>: the command exits
# 1 and reports one problem; exactly one line of its output holds the note of
# a decoded hit; that line starts with two spaces and <start>, and holds the
# reading's note after it.
noted_hit() {
  local start=$1 reading=$2 code line
  shift 2
  "$@" >"$WORK/decoded.out" 2>&1
  code=$?
  echo "the command exited $code"
  cat "$WORK/decoded.out"
  [ "$code" -eq 1 ] || return 1
  [ "$(grep -cF -- "$decoded" "$WORK/decoded.out")" -eq 1 ] || return 1
  grep -qF -- "1 problem(s) above" "$WORK/decoded.out" || return 1
  line=$(grep -F -- "$decoded" "$WORK/decoded.out")
  case $line in "  $start"*"$reading"*) ;; *) return 1 ;; esac
}
# decoded_hit <start> <command...>: the same, with no reading's note.
decoded_hit() {
  local start=$1
  shift
  noted_hit "$start" "" "$@"
}
# plain_hit <prefix> <command...>: the command exits 1, and exactly one line of
# its output holds <prefix>: a line with no note.
plain_hit() {
  local prefix=$1 code
  shift
  "$@" >"$WORK/decoded.out" 2>&1
  code=$?
  echo "the command exited $code"
  cat "$WORK/decoded.out"
  [ "$code" -eq 1 ] && [ "$(grep -cF -- "$prefix" "$WORK/decoded.out")" -eq 1 ] &&
    ! grep -F -- "$prefix" "$WORK/decoded.out" | grep -qF -- "$decoded"
}
on spelled && put handoff/spelled.txt "see ticket${hyphen}123 here" && commit "a note"
check "a keyword with a hyphen written as a reference, in a pushed file, refuses the push" 0 "" decoded_hit "handoff/spelled.txt:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote spelled
on hexspelled && printf 'x\nsee ticket%s123 here\n' "$hexhyphen" >"$pub/handoff/hexspelled.txt" && g add -- handoff/hexspelled.txt && commit "a note"
check "  and as a hexadecimal reference, with the line's own number" 0 "" decoded_hit "handoff/hexspelled.txt:2: holds a match of 'ticket-[0-9]+'" push
printf 'about ticket%s123\n' "$hyphen" >"$txt"
check "  and in a text" 0 "" decoded_hit "$txt:1: holds a match of 'ticket-[0-9]+'" text "$txt"
on msgref && put handoff/mr.txt "fine" && commit "this closes ticket${hyphen}42"
check "  and in a commit message" 0 "" decoded_hit "the commit message of $(g rev-parse HEAD | cut -c1-12), line 1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote msgref
g tag -a vref -m "a release for ticket${hyphen}7" main
check "  and in an annotated tag's message" 0 "" decoded_hit "the message of tag vref:1: holds a match of 'ticket-[0-9]+'" g push -q origin refs/tags/vref
truth "  and the tag did not reach the remote" not_tag vref
letter=$(printf '&#%s;' 112)
on folderref && put handoff/fr.txt "made for other${letter}roject here" && commit "a note"
check "a folder name with a letter written as a reference refuses the push" 0 "" decoded_hit "handoff/fr.txt:1: holds the folder name 'otherproject'" push
on references && put handoff/references.txt "a${nbsp}b &#x110000; c" && commit "a note"
check "a reference to an invisible character, or to no character, is no hit" 0 "" push
truth "  and the push reached the remote" on_remote references
once="&amp;$(printf '#%s;' 45)"
on once && put handoff/once.txt "see ticket${once}123 here" && commit "a note"
check "a reference is decoded once: an ampersand's reference in front of the rest of a hyphen's reference is no hit" 0 "" push
truth "  and the push reached the remote" on_remote once
feed=$(printf '&#%s;' 10)
on linebreak && printf 'line one\nbefore%sticket%s123 after\nline three\n' "$feed" "$hyphen" >"$pub/handoff/break.txt" && g add -- handoff/break.txt && commit "a note"
check "a decoded line break starts no new line: one hit, for the file's own line 2" 0 "" decoded_hit "handoff/break.txt:2: holds a match of 'ticket-[0-9]+'" push
nothing=$(printf '&#%s;' 1)
on nothing && put handoff/nothing.txt "see ticket${nothing}-123 here" && commit "a note"
check "a reference that decodes to nothing does not hide the keyword around it" 0 "" decoded_hit "handoff/nothing.txt:1: holds a match of 'ticket-[0-9]+'" push
on plainword && put handoff/plainword.txt "see ticket-123 here" && commit "a note"
check "a keyword written plainly is reported once, with no note" 0 "" plain_hit "handoff/plainword.txt:1:" push
on bothways && put handoff/both.txt "see ticket-123 and ticket${hyphen}123 here" && commit "a note"
check "  and so is a line that holds the keyword both ways" 0 "" plain_hit "handoff/both.txt:1:" push
# each reading of a text gets the decoded matching (in the text mode: a push
# refuses a file that is not UTF-8 text whatever it says). a text that is not
# UTF-8 is read with replacement characters.
printf 'x\377\nsee ticket%s123 here\n' "$hyphen" >"$WORK/rep.txt"
check "a keyword spelled with a reference in a text that is not UTF-8 refuses it" 0 "" noted_hit "$WORK/rep.txt:2: holds a match of 'ticket-[0-9]+'" " (read as utf-8, with replacement characters)" text "$WORK/rep.txt"
# a text with a NUL byte is also read as UTF-16, in each byte order, from
# byte 0 and from byte 1. each text here gives the keyword in one of those
# four readings only: with the keyword first in the file, a reading that
# pairs the bytes one byte off loses the keyword's first character; with the
# keyword last, with one digit and no line ending after it, such a reading
# loses that digit.
# wide <name> <byte order> <prefix> <first|last>: write such a text.
wide() {
  python3 -I -c 'import sys
name, word = sys.argv[5], "caf" + chr(233)
text = name + "23 here\n" + word + "\n" if sys.argv[4] == "first" else word + "\nsee " + name
open(sys.argv[1], "wb").write(sys.argv[3].encode() + text.encode(sys.argv[2]))' "$WORK/$1" "$2" "$3" "$4" "ticket${hyphen}1"
}
wide le0.json utf-16-le '' first
check "  and in UTF-16, little-endian, from byte 0" 0 "" noted_hit "$WORK/le0.json:1: holds a match of 'ticket-[0-9]+'" " (read as utf-16-le, from byte 0)" text "$WORK/le0.json"
wide be0.bin utf-16-be '' last
check "  and big-endian, from byte 0" 0 "" noted_hit "$WORK/be0.bin:2: holds a match of 'ticket-[0-9]+'" " (read as utf-16-be, from byte 0)" text "$WORK/be0.bin"
wide le1.dat utf-16-le x first
check "  and little-endian, from byte 1" 0 "" noted_hit "$WORK/le1.dat:1: holds a match of 'ticket-[0-9]+'" " (read as utf-16-le, from byte 1)" text "$WORK/le1.dat"
wide be1.xml utf-16-be x last
check "  and big-endian, from byte 1" 0 "" noted_hit "$WORK/be1.xml:2: holds a match of 'ticket-[0-9]+'" " (read as utf-16-be, from byte 1)" text "$WORK/be1.xml"
# the decoder follows a browser's rules: a reference with no semicolon, and
# a named reference that XML does not have, are decoded too. the keyword
# list gets three keywords for these cases and the next ones.
bare=$(printf '&#%s' 105)
on bareref && put handoff/bare.txt "see t${bare}cket-123 here" && commit "a note"
check "a decimal reference with no semicolon is decoded too" 0 "" decoded_hit "handoff/bare.txt:1: holds a match of 'ticket-[0-9]+'" push
barehex=$(printf '&#x%s' 74)
on barehexref && put handoff/bare-hex.txt "see ticke${barehex}-123 here" && commit "a note"
check "  and a hexadecimal reference with no semicolon" 0 "" decoded_hit "handoff/bare-hex.txt:1: holds a match of 'ticket-[0-9]+'" push
printf '# keywords\nsecretproject\nticket-[0-9]+\nsecret_plan\nplan&build\nxyx\n' >"$home/keywords.txt"
on lowbar && put handoff/lowbar.txt "see secret&lowbar;plan here" && commit "a note"
check "  and a named reference that XML does not have" 0 "" decoded_hit "handoff/lowbar.txt:1: holds a match of 'secret_plan'" push
on bareamp && put handoff/bare-amp.txt "see plan&ampbuild here" && commit "a note"
check "  and a named reference with no semicolon" 0 "" decoded_hit "handoff/bare-amp.txt:1: holds a match of 'plan&build'" push
# an ampersand that starts no reference is plain text. a match that holds
# one, and no reference, is judged as the line is spelled: the allowed text
# blanks a part of it, and a reference elsewhere on the line adds no hit.
printf 'README.md\tJane Secretproject\nhandoff/amp-part.txt\tplan&bu\n' >"$home/allowed.txt"
on amppart && put handoff/amp-part.txt "see plan&build here &amp; there" && commit "a note"
check "a plain keyword with an ampersand that an allowed text covers in part gets no new hit from a reference elsewhere" 0 "" push
truth "  and the push reached the remote" on_remote amppart
# after a match that is excused, or that holds no reference, the search goes
# on one character later: a match that overlaps it is still found.
xref=$(printf '&#%s;' 120)
yref=$(printf '&#%s;' 121)
printf 'README.md\tJane Secretproject\nhandoff/over.txt\txy%s\nhandoff/over-plain.txt\txyx\n' "$xref" >"$home/allowed.txt"
on over && put handoff/over.txt "xy${xref}" && commit "a note"
check "an allowed text that spells a match with a reference is excused" 0 "" push
truth "  and the push reached the remote" on_remote over
on overpast && put handoff/over.txt "xy${xref}yx" && commit "a note"
check "  but not a match that overlaps it and reaches past it" 0 "" decoded_hit "handoff/over.txt:1: holds a match of 'xyx'" push
on overplain && put handoff/over-plain.txt "xyx${yref}x" && commit "a note"
check "  nor a match that overlaps an allowed plain text and holds a reference" 0 "" decoded_hit "handoff/over-plain.txt:1: holds a match of 'xyx'" push
printf '# keywords\nsecretproject\nticket-[0-9]+\n' >"$home/keywords.txt"
# an allowed text excuses a match that lies wholly inside it, and nothing
# more: its own spelling of a keyword, with the reference, is excused, and
# another spelling of the same keyword is not. an allowed text that is only
# a hyphen's reference does not excuse a keyword whose hyphen is written as
# that reference. a match that holds no reference is judged as the line is
# spelled, as before: an allowed name stays excused on a line that holds
# references around it, and so does a keyword of which an allowed text
# covers only the first part.
printf 'README.md\tJane Secretproject\nhandoff/part.txt\t%s\nhandoff/named.txt\tJane Secretproject\nhandoff/partial.txt\tticket-1\nhandoff/whole.txt\tticket%s123\n' "$hyphen" "$hyphen" >"$home/allowed.txt"
on whole && put handoff/whole.txt "see ticket${hyphen}123 here" && commit "a note"
check "an allowed text that holds a reference excuses its own spelling of a keyword" 0 "" push
truth "  and the push reached the remote" on_remote whole
on wholeother && printf 'see ticket%s123 here\nsee ticket%s123 here\n' "$hyphen" "$hexhyphen" >"$pub/handoff/whole.txt" && g add -- handoff/whole.txt && commit "a note"
check "  but not another spelling of it: one hit, for the second spelling's line" 0 "" decoded_hit "handoff/whole.txt:2: holds a match of 'ticket-[0-9]+'" push
on wholelater && put handoff/whole.txt "see ticket${hyphen}123 and ticket${hexhyphen}123 here" && commit "a note"
check "  nor another spelling after it on the same line: each match is judged by itself" 0 "" decoded_hit "handoff/whole.txt:1: holds a match of 'ticket-[0-9]+'" push
on part && put handoff/part.txt "see ticket${hyphen}123 here" && commit "a note"
check "an allowed bare reference does not excuse a keyword that is spelled with it" 0 "" decoded_hit "handoff/part.txt:1: holds a match of 'ticket-[0-9]+'" push
on named && put handoff/named.txt "a${nbsp}b by Jane Secretproject &amp; friends" && commit "a note"
check "an allowed name stays excused on a line that holds references around it" 0 "" push
truth "  and the push reached the remote" on_remote named
on partial && put handoff/partial.txt "see ticket-123 here &amp; there" && commit "a note"
check "a plain keyword that an allowed text covers in part gets no new hit from a reference elsewhere" 0 "" push
truth "  and the push reached the remote" on_remote partial
printf 'README.md\tJane Secretproject\n' >"$home/allowed.txt"
# a decimal reference with more digits than Python turns into a number by
# default (a limit that bounds the time of the conversion) is read as its
# number says, as a browser reads it: a number above the last code point
# names no character, and zeros in front of a number do not change it. each
# long reference is built here.
zeros=$(printf '%05000d' 0)
nines=$(printf '%s' "$zeros" | tr 0 9)
long=$(printf '&#%s;' "$nines")
longbare=$(printf '&#%s' "$nines")
longhyphen=$(printf '&#%s%s;' "$zeros" 45)
# untraced: the output that check kept of its command holds no Python traceback.
untraced() { ! grep -qF Traceback "$WORK/out"; }
on longref && put handoff/long.txt "see ${long} here" && commit "a note"
check "a decimal reference of five thousand digits is no hit" 0 "" push
truth "  and no traceback" untraced
truth "  and the push reached the remote" on_remote longref
on longbare && put handoff/long-bare.txt "see ${longbare} here" && commit "a note"
check "  nor with no semicolon after its digits" 0 "" push
truth "  and no traceback" untraced
truth "  and the push reached the remote" on_remote longbare
on longhyphen && put handoff/zeros.txt "see ticket${longhyphen}123 here" && commit "a note"
check "a hyphen's decimal reference with thousands of zeros in front of its number is a hyphen: the keyword is found" 0 "" decoded_hit "handoff/zeros.txt:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote longhyphen
printf 'a text %s here\n' "$long" >"$txt"
check "a decimal reference of five thousand digits in a text is no hit" 0 "" text "$txt"
truth "  and no traceback" untraced
# a plain character comes from itself: an allowed text that spells a keyword
# with a reference stays excused on a line where another reference stands
# directly after it.
printf 'README.md\tJane Secretproject\nhandoff/next.txt\tticket%s1\n' "$hyphen" >"$home/allowed.txt"
on nextref && put handoff/next.txt "see ticket${hyphen}1${hyphen}notes here" && commit "a note"
check "an allowed text that spells a keyword with a reference stays excused when another reference follows it directly" 0 "" push
truth "  and the push reached the remote" on_remote nextref
# an allowed text excuses a decoded match only in the file that its entry
# names: a text and a commit's message name no file, so the same spelling
# there is a hit.
printf 'README.md\tJane Secretproject\nhandoff/own.txt\tticket%s5\n' "$hyphen" >"$home/allowed.txt"
on ownref && put handoff/own.txt "see ticket${hyphen}5 here" && commit "a note"
check "an allowed text that spells a keyword with a reference excuses it in its own file" 0 "" push
truth "  and the push reached the remote" on_remote ownref
printf 'see ticket%s5 here\n' "$hyphen" >"$txt"
check "  but not in a text" 0 "" decoded_hit "$txt:1: holds a match of 'ticket-[0-9]+'" text "$txt"
on ownmsg && put handoff/om.txt "fine" && commit "see ticket${hyphen}5 here"
check "  nor in a commit's message" 0 "" decoded_hit "the commit message of $(g rev-parse HEAD | cut -c1-12), line 1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote ownmsg
on ownlonger && put handoff/own.txt.old "see ticket${hyphen}5 here" && commit "a note"
check "  nor in a file whose path only holds the path it names" 0 "" decoded_hit "handoff/own.txt.old:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote ownlonger
# the same, with a path that ends with the path of the entry, or has the same
# last part: the entry names README.md at the top.
printf 'README.md\tJane Secretproject\nREADME.md\tticket%s5\n' "$hyphen" >"$home/allowed.txt"
on rdtop && put README.md "see ticket${hyphen}5 here" && commit "a note"
check "an allowed text that spells a keyword with a reference excuses it in the file at the top that its entry names" 0 "" push
on rdnested && put handoff/README.md "see ticket${hyphen}5 here" && commit "a note"
check "  but not in a file of a folder with the same last part" 0 "" decoded_hit "handoff/README.md:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote rdnested
# the same, with a folder as the path of the entry, at the start of the file's
# path and inside it.
printf 'README.md\tJane Secretproject\nhandoff\tticket%s5\nsub\tticket%s5\n' "$hyphen" "$hyphen" >"$home/allowed.txt"
on rdfoldertop && put handoff/x.txt "see ticket${hyphen}5 here" && commit "a note"
check "an allowed text that spells a keyword with a reference does not excuse it in a file under a folder that is the path its entry names" 0 "" decoded_hit "handoff/x.txt:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote rdfoldertop
on rdfolderin && put handoff/sub/z.txt "see ticket${hyphen}5 here" && commit "a note"
check "  nor in a file under a folder of that name inside the file's path" 0 "" decoded_hit "handoff/sub/z.txt:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote rdfolderin
printf 'README.md\tJane Secretproject\n' >"$home/allowed.txt"
# the decoded line is what html.unescape gives for the line: a line feed that
# a reference decodes to stays in it, and a keyword that needs a blank
# character between two words finds them.
printf '# keywords\nsecretproject\nticket-[0-9]+\nsecret\\splan\n' >"$home/keywords.txt"
on feedref && put handoff/feed.txt "see secret${feed}plan here" && commit "a note"
check "a line feed written as a reference stays in the decoded line: a keyword that needs a blank between two words is found" 0 "" decoded_hit "handoff/feed.txt:1: holds a match of 'secret\\\\splan'" push
truth "  and the push did not reach the remote" not_on_remote feedref
printf '# keywords\nsecretproject\nticket-[0-9]+\n' >"$home/keywords.txt"
capxhyphen=$(printf '&#X%s;' 2d)
on capxref && put handoff/capx.txt "see ticket${capxhyphen}123 here" && commit "a note"
check "a hexadecimal reference with a capital X and a small digit is decoded too" 0 "" decoded_hit "handoff/capx.txt:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote capxref
# in the decoded matching, as in the matching of a line as spelled, the
# keywords come first, then the folder names.
on orderref && put handoff/order.txt "made for other${letter}roject, see ticket${hyphen}1" && commit "a note"
check "a line with a folder name and then a keyword, each spelled with a reference, names the keyword" 0 "" decoded_hit "handoff/order.txt:1: holds a match of 'ticket-[0-9]+'" push
truth "  and the push did not reach the remote" not_on_remote orderref
# a path, a ref's name, a tag's own name and an identity are matched as one
# string, as they are spelled: nothing shows a reference in them as its
# character.
on_tag() { git -C "$remote" rev-parse -q --verify "refs/tags/$1" >/dev/null; }
on authorref && put handoff/ar.txt "fine" && GIT_AUTHOR_NAME="Ticket${hyphen}1" g commit -q --no-verify -m "a note"
check "an author's name that spells a keyword with a reference passes" 0 "" push
truth "  and the push reached the remote" on_remote authorref
on pathref && put "handoff/ticket${hyphen}2.txt" "fine" && commit "a note"
check "a path that spells a keyword with a reference passes" 0 "" push
truth "  and the push reached the remote" on_remote pathref
on "ticket${hyphen}3" && put handoff/br.txt "fine" && commit "a note"
check "a branch name that spells a keyword with a reference passes" 0 "" push
truth "  and the push reached the remote" on_remote "ticket${hyphen}3"
g tag -a "ticket${hyphen}4" -m "a release" main
check "an annotated tag whose own name spells a keyword with a reference passes, pushed under a clean ref name" 0 "" g push -q origin "refs/tags/ticket${hyphen}4:refs/tags/v6"
truth "  and the tag reached the remote" on_tag v6
# a tag's tagger and a commit's committer are identities too: each is matched
# as one string, as it is spelled.
GIT_COMMITTER_NAME="Ticket${hyphen}7" g tag -a v7 -m "a release" main
check "an annotated tag whose tagger's name spells a keyword with a reference passes" 0 "" g push -q origin refs/tags/v7
truth "  and the tag reached the remote" on_tag v7
on committerref && put handoff/cr.txt "fine" && GIT_COMMITTER_NAME="Ticket${hyphen}8" g commit -q --no-verify -m "a note"
check "a committer's name that spells a keyword with a reference passes" 0 "" push
truth "  and the push reached the remote" on_remote committerref
# the decoded text of a line is what html.unescape gives for that line, for
# every reference, not only for the ones that the cases above spell. the
# gate's own decode, taken from the file that GATE names, is compared with
# html.unescape on a list of lines that this code builds: each named
# reference of Python's table; numbers at the edges of the code points, each
# as a decimal and a hexadecimal reference, with and without zeros in front
# and a semicolon, alone and between two letters; and a few lines of
# ampersands that start no reference. each reference is built from its
# number. the comparison fails, and never passes or skips, when decode cannot
# be taken.
# decode_equal: decode gives what html.unescape gives for each line.
decode_equal() {
  python3 -I -B - "$GATE" <<'EOF'
import html, html.entities, importlib.util, sys
# the gate's file, loaded as a module under another name than the main one,
# so that it runs no command.
spec = importlib.util.spec_from_file_location('gate_under_test', sys.argv[1])
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)
decode = gate.decode
# the list of lines. a reference is built from its number.
def reference(number, form, zeros, end):
    digits = {'decimal': str(number), 'x': 'x' + format(number, 'x'), 'X': 'X' + format(number, 'X')}[form]
    return '&' + chr(35) + '0' * zeros + digits + end
numbers = [0, 1, 9, 10, 11, 12, 13, 32, 45, 127, 128, 159, 160, 55296, 65533, 65535, 65536,
           1000000, 1114111, 1114112, 9999999, 10000000]
references = []
for number in numbers:
    for form, zeros in (('decimal', 0), ('x', 0), ('X', 0), ('decimal', 1), ('decimal', 7)):
        for end in (';', ''):
            references.append(reference(number, form, zeros, end))
lines = ['&' + name for name in html.entities.html5]
lines += references
lines += ['k' + r + 'z' for r in references]
lines += [reference(10, 'decimal', 0, '') + reference(45, 'x', 0, ';'),
          '&amp;' + chr(35) + str(45) + ';',
          '&', '&' + chr(35), '&' + chr(35) + 'x', '&;', 'plain letters']
differ = []
for line in lines:
    want = html.unescape(line)
    try:
        got = decode(line)[0]
    except Exception as error:
        got = 'it raised ' + repr(error)
    if got != want:
        differ.append((line, got, want))
print(f'compared {len(lines)} lines: {len(differ)} differ')
for line, got, want in differ[:5]:
    print(f'  {line!r}: decode gives {got!r}, html.unescape gives {want!r}')
sys.exit(1 if differ or not lines else 0)
EOF
}
check "the gate's decoded text of each line of a list is what html.unescape gives for it" 0 "" decode_equal
# all three things that decode returns, not only its text, are what a model
# of the decoding gives, written in this case's own lines: the stretches of a
# line are the matches of the pattern that Python's html module uses for one
# reference; a stretch decodes to what html.unescape gives for it alone (a
# decimal reference reads as its number says: the zeros in front of it do not
# count, and a number of more than seven digits is the replacement
# character); a stretch that decodes to itself is no reference; a plain
# character comes from itself, and each character that a reference decodes to
# comes from that reference's whole stretch. the model's own text is checked
# against html.unescape for each line that html.unescape can read. the list
# holds the lines of the comparison above and, beside them: two stretches
# with blanks, letters and words around them; hexadecimal references with
# digits of both cases and zeros in front; stretches that name nothing; names
# that the decoder reads by a shorter entry of its table; and decimal
# references of five thousand digits. the comparison fails, and never passes
# or skips, when decode cannot be taken.
# decode_model: decode gives what the model gives for each line.
decode_model() {
  python3 -I -B - "$GATE" <<'EOF'
import html, html.entities, importlib.util, re, sys
# decode, taken from the gate's file: the file is loaded as a module under a
# name of its own, not as the main one, so that it runs no command. anything
# that goes wrong here fails the comparison: it never passes without having
# compared.
try:
    spec = importlib.util.spec_from_file_location('gate_model_check', sys.argv[1])
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    decode = loaded.decode
except Exception as error:
    print(f'decode cannot be taken from {sys.argv[1]}: {error!r}')
    sys.exit(1)
# the model of decode, written from the rules of the decoding and not from
# the program's lines. a stretch is a match of the pattern that Python's
# html module uses for one reference (a copy of it, kept here).
STRETCH = re.compile(r'&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)')
# a decimal reference: its digits, then its semicolon or none.
DECIMAL_FORM = re.compile('&' + chr(35) + '([0-9]+)(;?)')
def stretch_text(stretch):
    # what one stretch decodes to. a decimal reference reads as its number
    # says: the zeros in front of it do not count, and a number of more than
    # seven digits is the replacement character.
    decimal = DECIMAL_FORM.fullmatch(stretch)
    if decimal is None:
        return html.unescape(stretch)
    number = decimal.group(1).lstrip('0') or '0'
    if len(number) > 7:
        return chr(0xFFFD)
    return html.unescape('&' + chr(35) + number + decimal.group(2))
def model(line):
    # (start, end, decoded text) of each stretch that is a reference: one that
    # does not decode to itself.
    found = []
    for m in STRETCH.finditer(line):
        out = stretch_text(m.group())
        if out != m.group():
            found.append((m.start(), m.end(), out))
    pieces, spans, i = [], [], 0
    for start, end, out in found + [(len(line), len(line), '')]:
        # the plain characters up to the reference, each from itself.
        while i < start:
            pieces.append(line[i])
            spans.append((i, i + 1))
            i += 1
        # the reference's characters, each from its whole stretch.
        pieces.append(out)
        spans += [(start, end)] * len(out)
        i = end
    return ''.join(pieces), spans, [(start, end) for start, end, _ in found]
def too_long(line):
    # whether the line holds a decimal reference of more than 4300 digits:
    # html.unescape raises for such a line.
    for m in STRETCH.finditer(line):
        decimal = DECIMAL_FORM.fullmatch(m.group())
        if decimal is not None and len(decimal.group(1)) > 4300:
            return True
    return False
# the list of lines. each numeric reference is built from its number.
def numeric(number, form, zeros=0, end=';'):
    digits = {'decimal': str(number), 'x': 'x' + format(number, 'x'), 'X': 'X' + format(number, 'X')}[form]
    return '&' + chr(35) + '0' * zeros + digits + end
# the lines of the comparison with html.unescape: each named reference of
# Python's table; numbers at the edges of the code points, alone and between
# two letters; and ampersands that start no reference.
edges = [0, 1, 9, 10, 11, 12, 13, 32, 45, 127, 128, 159, 160, 55296, 65533, 65535, 65536,
         1000000, 1114111, 1114112, 9999999, 10000000]
alone = [numeric(n, form, zeros, end) for n in edges
         for form, zeros in (('decimal', 0), ('x', 0), ('X', 0), ('decimal', 1), ('decimal', 7))
         for end in (';', '')]
lines = ['&' + name for name in html.entities.html5] + alone + ['k' + r + 'z' for r in alone]
lines += [numeric(10, 'decimal', 0, '') + numeric(45, 'x'), '&amp;' + numeric(45, 'decimal'),
          '&', '&' + chr(35), '&' + chr(35) + 'x', '&;', 'plain letters']
# stretches beside plain texts: blanks beside a reference, a reference that
# decodes to no character, a stretch that names nothing, and a name that the
# decoder reads by a shorter entry of its table. (a tab is written as chr(9)
# so that it can be seen.)
stretches = [numeric(45, 'decimal'), numeric(45, 'decimal', end=''), '&' + chr(35) + 'X' + format(45, 'x') + ';',
             numeric(160, 'decimal'), numeric(10, 'decimal'), numeric(1, 'decimal'),
             '&amp;', '&lt', '&zzz;', '&notit;']
plain = ['', ' ', 'k', ' k ', ' two words ', chr(9)]
lines += stretches
lines += [a + r1 + b + r2 + c for r1 in stretches for r2 in stretches for a in plain for b in plain for c in plain]
# hexadecimal references: digits in small letters, in capitals and in both,
# with zeros in front, a small or a capital x, with a semicolon and without.
def both_cases(digits):
    letters = [i for i, c in enumerate(digits) if c.isalpha()]
    return ''.join(c.upper() if i in letters[1::2] else c.lower() for i, c in enumerate(digits))
hexes = []
for n in (0x2D, 0xA0, 0xAB, 0x200B, 0xFEFF, 0xFFFD, 0x1F4A9, 0x10FFFF):
    for digits in (format(n, 'x'), format(n, 'X'), both_cases(format(n, 'x'))):
        for x in ('x', 'X'):
            for zeros in (0, 2):
                for end in (';', ''):
                    hexes.append('&' + chr(35) + x + '0' * zeros + digits + end)
lines += hexes + ['k' + r + 'z' for r in hexes]
# stretches in a named reference's form that name nothing.
nothing = [s + end for s in ('&zzz', '&qwerty', '&Zq9') for end in (';', '')]
lines += nothing + ['k' + s + 'z' for s in nothing] + [' ' + s + ' ' for s in nothing]
lines += ['&' + 'z' * 32 + ';', '&' + 'z' * 33 + ';']
# names that the decoder reads by a shorter entry of its table.
shorter = [s + end for s in ('&ampx', '&copyz', '&ltfoo', '&regq', '&notq') for end in (';', '')]
lines += shorter + ['k' + s + 'z' for s in shorter]
# decimal references longer than Python turns into a number by default.
long_refs = ['&' + chr(35) + digits + end for digits in ('9' * 5000, '0' * 5000 + str(45)) for end in (';', '')]
lines += long_refs + ['k' + r + 'z' for r in long_refs]
# an ampersand's named reference, then a number sign, a hyphen's number and a
# semicolon: decoded once, that is the rest of a decimal reference as plain
# text, not a hyphen.
lines.append('&amp;' + chr(35) + str(45) + ';')
# what stands right after a stretch with no semicolon: each printable ASCII
# character, a tab, a line feed, a form feed, a carriage return and a letter
# that is not ASCII (the last five written with chr() so that each can be
# seen), after eight such stretches: a hyphen's decimal reference, the same
# with a zero in front of its number, a hyphen's hexadecimal reference with a
# small x and a capital digit and with a capital X and a small digit, the
# names amp and lt, a name that the decoder reads by a shorter entry of its
# table, and a stretch that names nothing. a pattern for a stretch that takes
# one character more, or one fewer, gives another span or another text on one
# of these lines.
open_ends = [numeric(45, 'decimal', end=''), numeric(45, 'decimal', zeros=1, end=''),
             '&' + chr(35) + 'x2D', '&' + chr(35) + 'X2d', '&amp', '&lt', '&notit', '&zzz']
followers = [chr(n) for n in range(32, 127)] + [chr(9), chr(10), chr(12), chr(13), chr(233)]
lines += [s + c for s in open_ends for c in followers]
lines += ['k' + s + c + 'z' for s in open_ends for c in followers]
# how long a name may be: the decoder reads amp at the start of each of these,
# so each is a reference, with 31, 32 and 33 letters after the ampersand, with
# a semicolon and without one.
lines += ['&amp' + 'z' * (n - 3) + end for n in (31, 32, 33) for end in (';', '')]
# an ampersand and one character; the same with a semicolon; an ampersand, a
# number sign and the character; and the same with an x after the number sign.
lines += ['&' + c for c in followers] + ['&' + c + ';' for c in followers]
lines += ['&' + chr(35) + c for c in followers] + ['&' + chr(35) + 'x' + c for c in followers]
# characters that are not ASCII, each written with chr() so that it can be
# seen: four decimal digits that a pattern's shorthand for a digit takes in a
# text (the Arabic-Indic digit three, the Devanagari digit zero, the
# full-width digit three, and the mathematical bold digit three, which lies
# outside the first plane), a digit that it does not take (the superscript
# two), the full-width capital A, and three letters whose other case is
# another letter or more than one (the sharp s, the Kelvin sign and the
# capital I with a dot above). each stands right after each stretch with no
# semicolon above, alone and between two letters; and after an ampersand, with
# and without a semicolon, and after an ampersand and a number sign, with and
# without an x.
wide = [chr(0x663), chr(0x966), chr(0xff13), chr(0x1d7d1), chr(0xb2), chr(0xff21), chr(0xdf), chr(0x212a), chr(0x130)]
lines += [s + c for s in open_ends for c in wide]
lines += ['k' + s + c + 'z' for s in open_ends for c in wide]
lines += ['&' + c for c in wide] + ['&' + c + ';' for c in wide]
lines += ['&' + chr(35) + c for c in wide] + ['&' + chr(35) + 'x' + c for c in wide]
# what stands right after a stretch WITH its semicolon: each character of the
# two lists above (a semicolon among them, so that a second semicolon follows
# the stretch's own), alone and between two letters, after seven such
# stretches: a hyphen's decimal reference, the same with a zero in front of its
# number, a hyphen's hexadecimal reference with a small x and with a capital
# X, the names amp and lt, and a name that the decoder reads by a shorter entry
# of its table. a pattern for a stretch that takes one character more gives
# another span on one of these lines.
closed = [numeric(45, 'decimal'), numeric(45, 'decimal', zeros=1), '&' + chr(35) + 'x2D;', '&' + chr(35) + 'X2d;',
          '&amp;', '&lt;', '&notit;']
lines += [s + c for s in closed for c in followers + wide]
lines += ['k' + s + c + 'z' for s in closed for c in followers + wide]
# the comparison.
PARTS = ('the text', 'the spans of its characters', 'the spans of its references')
wrong, differ = [], []
for line in lines:
    want = model(line)
    if not too_long(line) and want[0] != html.unescape(line):
        wrong.append((line, want[0], html.unescape(line)))
    try:
        text, where, refs = decode(line)
        got = (text, list(where), list(refs))
    except Exception as error:
        differ.append((line, [('the call', 'it raised ' + repr(error), 'three results')]))
        continue
    parts = [(part, g, w) for part, g, w in zip(PARTS, got, want) if g != w]
    if parts:
        differ.append((line, parts))
if wrong:
    print(f'the model is wrong: its text differs from html.unescape for {len(wrong)} lines')
    for line, mine, theirs in wrong[:5]:
        print(f'  {line!r}: the model gives {mine!r}, html.unescape gives {theirs!r}')
print(f'compared {len(lines)} lines: {len(differ)} differ')
for line, parts in differ[:5]:
    for part, g, w in parts:
        print(f'  {line!r}: {part}: decode gives {g!r}, the model gives {w!r}')
sys.exit(1 if wrong or differ or not lines else 0)
EOF
}
check "the gate's decode gives, for each line of a list, the text, each character's span and each reference's span that a model of the decoding gives" 0 "" decode_model
# the decoded search itself (the method decoded of the gate home), not only
# decode, gives for each entry of a list what a model of the search gives,
# written in this case's own lines: the decoded text and its spans are those
# of the model above; a line with no reference has no decoded hit; the matches
# of a keyword are, for each position of the decoded text in order, the match
# that starts there, and a match with no character is left out; a match's
# span as spelled runs from where its first character comes from to where its
# last character comes from; a match counts when the span of a reference lies
# inside its span; a match that counts is excused when an occurrence of an
# allowed text of the file that the call names, in the line as spelled,
# starts at or before the span's start and ends at or after its end; the hit
# is the first keyword, in the list's order, then the first folder name, with
# a match that counts and is not excused. an entry is a line, the keywords
# and folder names, the allowed texts with the file that each is for, and the
# file that the call names. the lines: a keyword with a hyphen, spelled with a
# reference in six ways, with texts in front of it and behind it (a letter, a
# named reference, a reference that decodes to nothing, the keyword as plain
# text, the keyword in another spelling). the allowed texts: each text of the
# line that starts up to two characters before or after the keyword's spelled
# start and ends up to two characters before or after its spelled end; two
# texts that each cover only a part of it; its spelling with one more
# character at one end, which does not stand on the line; the text that
# covers it exactly, for another file than the call names; and the same for
# the call's own file, in a call that names no file. the keywords: the
# keyword; the keyword and its second word, in both orders; a keyword whose
# matches start one character apart; one that matches only an empty text; one
# that matches only a plain letter; any two letters, and any three, whose
# matches overlap one another; and the keyword as a folder name, once where
# no keyword matches and once behind its second word as a keyword. the gate
# home's three lists are made in memory, as the gate builds them from its
# files: no gate home is read. the model is checked on four entries whose
# result is written out here. each call of the search gets five seconds: a
# search that does not end fails the case at once. the comparison fails, and
# never passes or skips, when the search cannot be taken.
# hit_model: the search gives what the model gives for each entry.
hit_model() {
  python3 -I -B - "$GATE" <<'EOF'
import html, importlib.util, re, signal, sys, types
# the search, taken from the gate's file: the file is loaded as a module under
# a name of its own, not as the main one, so that it runs no command. anything
# that goes wrong here fails the comparison: it never passes without having
# compared.
try:
    spec = importlib.util.spec_from_file_location('gate_search_check', sys.argv[1])
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    search = loaded.Home.decoded
    EDGES = loaded.EDGE_BEFORE, loaded.EDGE_AFTER
except Exception as error:
    print(f'the decoded search cannot be taken from {sys.argv[1]}: {error!r}')
    sys.exit(1)
# the model of decode, as in the comparison above (a copy of it, kept here so
# that this case is one program of its own).
STRETCH = re.compile(r'&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)')
DECIMAL_FORM = re.compile('&' + chr(35) + '([0-9]+)(;?)')
def stretch_text(stretch):
    decimal = DECIMAL_FORM.fullmatch(stretch)
    if decimal is None:
        return html.unescape(stretch)
    number = decimal.group(1).lstrip('0') or '0'
    if len(number) > 7:
        return chr(0xFFFD)
    return html.unescape('&' + chr(35) + number + decimal.group(2))
def model(line):
    found = []
    for m in STRETCH.finditer(line):
        out = stretch_text(m.group())
        if out != m.group():
            found.append((m.start(), m.end(), out))
    pieces, spans, i = [], [], 0
    for start, end, out in found + [(len(line), len(line), '')]:
        while i < start:
            pieces.append(line[i])
            spans.append((i, i + 1))
            i += 1
        pieces.append(out)
        spans += [(start, end)] * len(out)
        i = end
    return ''.join(pieces), spans, [(start, end) for start, end, _ in found]
decoded = {}
def decoded_model(line):
    if line not in decoded:
        decoded[line] = model(line)
    return decoded[line]
# the model of the search. patterns: (what a hit names, the pattern), in the
# list's order; texts: the allowed texts of the file that the call names.
def model_hit(line, patterns, texts):
    text, spans, refs = decoded_model(line)
    if not refs:
        return None
    for what, pattern in patterns:
        for p in range(len(text) + 1):
            m = pattern.match(text, p)
            if m is None or m.end() == m.start():
                continue
            # the match's span as spelled, and whether a reference lies in it.
            first, last = spans[m.start()][0], spans[m.end() - 1][1]
            if not [r for r in refs if first <= r[0] and r[1] <= last]:
                continue
            # each occurrence of each allowed text in the line as spelled.
            around = [t for t in texts for q in range(len(line) + 1)
                      if line[q:q + len(t)] == t and q <= first and last <= q + len(t)]
            if not around:
                return what
    return None
# the gate home's lists, in the form that the gate builds from its files: each
# keyword with its pattern, each folder name with its pattern (a whole name,
# with the gate's own edges), and each allowed text with the file it is for.
compiled = {}
def keyword_pattern(keyword):
    if ('keyword', keyword) not in compiled:
        compiled[('keyword', keyword)] = re.compile(keyword, re.IGNORECASE)
    return compiled[('keyword', keyword)]
def folder_pattern(folder):
    if ('folder', folder) not in compiled:
        compiled[('folder', folder)] = re.compile(EDGES[0] + re.escape(folder) + EDGES[1], re.IGNORECASE)
    return compiled[('folder', folder)]
def model_of(line, keywords, folders, allowed, rel):
    kinds = [(f'a match of {k!r}', keyword_pattern(k)) for k in keywords]
    kinds += [(f'the folder name {f!r}', folder_pattern(f)) for f in folders]
    return model_hit(line, kinds, [t for path, t in allowed if rel is not None and path == rel])
# the list of entries. each decimal reference is built from its number.
def dec(number):
    return '&' + chr(35) + str(number) + ';'
first_word, second_word = 'secret', 'plan'
name = first_word + '-' + second_word
# the keyword in six spellings: its hyphen as a decimal reference, the same
# with no semicolon, its hyphen as a hexadecimal reference with a capital X,
# its first letter as a decimal reference, its last letter as one, and the
# keyword as plain text with a reference that decodes to no character
# between two letters of its first word.
spellings = [first_word + dec(45) + second_word,
             first_word + dec(45)[:-1] + second_word,
             first_word + '&' + chr(35) + 'X2D;' + second_word,
             dec(ord(name[0])) + name[1:],
             name[:-1] + dec(ord(name[-1])),
             name[:3] + dec(1) + name[3:]]
def other(spelling):
    # the keyword once more, in another spelling than the first: its hyphen as
    # a hexadecimal reference, or as a decimal one where the first spelling
    # has a hexadecimal one.
    hyphen = dec(45) if spelling == spellings[2] else '&' + chr(35) + 'x2D;'
    return first_word + hyphen + second_word
fronts = ['', 'q ', '&lt;', dec(1), name + ' ']
lines = [front + spelling + back for spelling in spellings for front in fronts
         for back in ('', ' z', '&amp;', dec(1), ' ' + other(spelling), ' ' + name)]
# the keyword's first word and a hyphen's decimal reference at the line's end:
# a keyword that matches an empty text matches at the very end of its decoded
# text.
lines += [first_word + dec(45), first_word + dec(45)[:-1]]
NAME = re.compile(re.escape(name), re.IGNORECASE)
def name_span(line):
    # the span as spelled of the line's first match of the keyword that holds
    # a reference, or None.
    text, spans, refs = decoded_model(line)
    for p in range(len(text)):
        m = NAME.match(text, p)
        if m:
            a, b = spans[m.start()][0], spans[m.end() - 1][1]
            if [r for r in refs if a <= r[0] and r[1] <= b]:
                return a, b
    return None
own, elsewhere = 'handoff/one.txt', 'handoff/other.txt'
def allowed_lists(line):
    # (the allowed texts with their files, the file that the call names).
    span = name_span(line)
    if span is None:
        return [([], own), ([(own, line)], own)]
    s, e = span
    # the texts that cover the match exactly, that miss one or two characters
    # at one end or at both, and that reach one or two characters further.
    lists = [[line[a:b]] for a in range(s - 2, s + 3) for b in range(e - 2, e + 3) if 0 <= a < b <= len(line)]
    # no text; two texts that each cover only a part; and the spelling with
    # one more character at its end, or in front, that the line does not have
    # there, so that the text does not stand on the line.
    lists += [[], [line[s + 1:e], line[s:e - 1]]]
    lists += [[next(line[s:e] + c for c in '!?/' if line[s:e] + c not in line)],
              [next(c + line[s:e] for c in '!?/' if c + line[s:e] not in line)]]
    pairs = [([(own, t) for t in texts], own) for texts in lists]
    # the text that covers the match exactly, for another file than the call
    # names; and for the call's own file, in a call that names no file.
    return pairs + [([(elsewhere, line[s:e])], own), ([(own, line[s:e])], None)]
# (the last two keywords, any two letters and any three, have a match at
# each run of that many letters: a match that holds no reference is directly
# followed by one that does.)
pattern_lists = [([name], []), ([name, second_word], []), ([second_word, name], []), (['s?' + name[1:]], []),
                 (['(?<=-)'], []), (['q'], []), (['q'], [name]), ([second_word], [name]), (['[a-z]{2}'], []), (['[a-z]{3}'], [])]
entries = [(line, keywords, folders, allowed, rel) for line in lines for keywords, folders in pattern_lists
           for allowed, rel in allowed_lists(line)]
# the model's own check: four entries whose result is written out here.
hit = f'a match of {name!r}'
fixed = [(spellings[0], [name], [], [], own, hit),
         (spellings[0], [name], [], [(own, spellings[0])], own, None),
         (spellings[0], [name], [], [(own, spellings[0][1:])], own, hit),
         (name, [name], [], [], own, None)]
entries += [entry[:5] for entry in fixed]
# an allowed text that stands more than once on its line: each of its
# occurrences is tried. each spelling of the keyword stands two times, and
# three times, on its line, one space apart. the text that is the spelling
# covers each match; a space and the spelling covers each but the first, so
# the first is a hit; the spelling and a space covers each but the last, so
# the last is a hit; no text leaves each match a hit.
repeated = []
for spelling in spellings:
    for count in (2, 3):
        line = ' '.join([spelling] * count)
        repeated += [(line, [spelling], None), (line, [' ' + spelling], hit), (line, [spelling + ' '], hit)]
    repeated.append((spelling + ' ' + spelling, [], hit))
    # occurrences that overlap: in the line of three, the text of two
    # spellings and the space between them stands at the line's start and
    # once more one spelling and a space later, sharing the middle spelling.
    # the first occurrence covers the first two matches; the second covers the
    # second and the third, and only it covers the third: no hit. a fourth
    # match in another spelling after them is covered by neither: a hit.
    three, two = ' '.join([spelling] * 3), spelling + ' ' + spelling
    repeated += [(three, [two], None), (three + ' ' + other(spelling), [two], hit)]
entries += [(line, keywords, folders, [(own, t) for t in texts], own)
            for line, texts, _ in repeated for keywords, folders in pattern_lists]
# the model's result for each of these, with the keyword alone, is written out
# above: it is checked as the four entries are.
fixed += [(line, [name], [], [(own, t) for t in texts], own, want) for line, texts, want in repeated]
wrong = []
for line, keywords, folders, allowed, rel, want in fixed:
    got = model_of(line, keywords, folders, allowed, rel)
    if got != want:
        wrong.append((line, keywords, folders, allowed, rel, got, want))
# each call of the search gets five seconds.
current = None
def ring(signum, frame):
    print(f'the decoded search did not end inside 5 seconds, on the entry {current!r}')
    sys.exit(1)
signal.signal(signal.SIGALRM, ring)
differ = []
for line, keywords, folders, allowed, rel in entries:
    want = model_of(line, keywords, folders, allowed, rel)
    home = types.SimpleNamespace(patterns=[(k, keyword_pattern(k)) for k in keywords],
                                 folders=[(f, folder_pattern(f)) for f in folders], allowed=list(allowed))
    current = (line, keywords, folders, allowed, rel)
    try:
        signal.alarm(5)
        try:
            got = search(home, line, rel)
        finally:
            signal.alarm(0)
    except Exception as error:
        got = 'it raised ' + repr(error)
    if got != want:
        differ.append((line, keywords, folders, allowed, rel, got, want))
if wrong:
    print(f'the model is wrong: it gives another result than the one written out for {len(wrong)} entries')
    for line, keywords, folders, allowed, rel, got, want in wrong:
        print(f'  {line!r}, keywords {keywords!r}, folder names {folders!r}, allowed texts {allowed!r}, '
              f'the file {rel!r}: the model gives {got!r}, not {want!r}')
print(f'compared {len(entries)} entries: {len(differ)} differ')
for line, keywords, folders, allowed, rel, got, want in differ[:5]:
    print(f'  {line!r}, keywords {keywords!r}, folder names {folders!r}, allowed texts {allowed!r}, '
          f'the file {rel!r}: the search gives {got!r}, the model gives {want!r}')
sys.exit(1 if wrong or differ or not entries else 0)
EOF
}
check "the gate's decoded search gives, for each entry of a list of lines, keywords, folder names and allowed texts, the hit that a model of the search gives" 0 "" hit_model
# the same two comparisons on inputs that a generator draws at random, so that
# a kind of line that no list above names is still tried: decode gives what
# the model of the decoding gives, and the decoded search (the method decoded
# of the gate home) gives what the model of the search gives. the generator
# has a seed of its own, written here: each run draws the same inputs in the
# same order, so that a run on another copy of the gate tries the same inputs,
# and a failure can be run again. it never calls the gate's code: the span of
# each occurrence of the keyword is where it placed the spelling. a line of
# the decode comparison is made of up to twelve pieces, each drawn from these:
# one character (each printable ASCII character, a tab, and each character of
# the list of characters that are not ASCII above); a decimal reference with
# no zero, one zero or two zeros in front of its number; a hexadecimal
# reference with a small or a capital x and digits in small or in capital
# letters; each with its semicolon or without it, of these numbers: 0, 1, 9, a
# hyphen's, one that the decoder maps by a table of its own, an accented
# letter's, an Arabic-Indic digit's, one that names no character, the last
# character's, one past it, and a number of twelve digits; a named reference
# with its semicolon or without it (amp, lt, gt, AMP, not, notit, a name that
# names nothing, and names of 31, 32 and 33 letters that start with amp); an
# ampersand alone, an ampersand and a number sign, and those two and an x. an
# entry of the search comparison: pieces, the keyword spelled with each of its
# characters as itself or as a reference to it (at least one reference), and
# pieces; on about a third of the entries the same spelling once more, and on
# about a sixth another spelling, each followed by pieces. its keywords: the
# keyword, and on about half of the entries one more keyword of the list
# above, before or after it; on about a sixth of the entries the keyword is a
# folder name instead, and no keyword matches. its allowed texts: from none to
# three, each a text of the line around the spelled span of one occurrence of
# the keyword (from two characters before its start to two after it, and from
# two characters before its end to two after it), one whole occurrence, a part
# of the line drawn at random, or a text that does not stand on the line; each
# for the file that the call names, or on some entries for another file; and
# on some entries the call names no file. the gate home's lists are made in
# memory, as in the comparison above. each call of the gate's code gets five
# seconds. the comparison fails, and never passes or skips, when a function
# cannot be taken, when a call raises, or when a list is empty.
# random_model: the gate gives what the models give for each drawn input.
random_model() {
  python3 -I -B - "$GATE" <<'EOF'
import html, html.entities, importlib.util, random, re, signal, sys, types
# decode and the search, taken from the gate's file: the file is loaded as a
# module under a name of its own, not as the main one, so that it runs no
# command. anything that goes wrong here fails the comparison: it never passes
# without having compared.
try:
    spec = importlib.util.spec_from_file_location('gate_random_check', sys.argv[1])
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    decode, search = loaded.decode, loaded.Home.decoded
    EDGES = loaded.EDGE_BEFORE, loaded.EDGE_AFTER
except Exception as error:
    print(f'decode and the decoded search cannot be taken from {sys.argv[1]}: {error!r}')
    sys.exit(1)
# the model of decode, as in the comparisons above (a copy of it, kept here so
# that this case is one program of its own).
STRETCH = re.compile(r'&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)')
DECIMAL_FORM = re.compile('&' + chr(35) + '([0-9]+)(;?)')
def stretch_text(stretch):
    decimal = DECIMAL_FORM.fullmatch(stretch)
    if decimal is None:
        return html.unescape(stretch)
    number = decimal.group(1).lstrip('0') or '0'
    if len(number) > 7:
        return chr(0xFFFD)
    return html.unescape('&' + chr(35) + number + decimal.group(2))
def model(line):
    found = []
    for m in STRETCH.finditer(line):
        out = stretch_text(m.group())
        if out != m.group():
            found.append((m.start(), m.end(), out))
    pieces, spans, i = [], [], 0
    for start, end, out in found + [(len(line), len(line), '')]:
        while i < start:
            pieces.append(line[i])
            spans.append((i, i + 1))
            i += 1
        pieces.append(out)
        spans += [(start, end)] * len(out)
        i = end
    return ''.join(pieces), spans, [(start, end) for start, end, _ in found]
decoded = {}
def decoded_model(line):
    if line not in decoded:
        decoded[line] = model(line)
    return decoded[line]
# the model of the search, as in the comparison above. patterns: (what a hit
# names, the pattern), in the list's order; texts: the allowed texts of the file
# that the call names.
def model_hit(line, patterns, texts):
    text, spans, refs = decoded_model(line)
    if not refs:
        return None
    for what, pattern in patterns:
        for p in range(len(text) + 1):
            m = pattern.match(text, p)
            if m is None or m.end() == m.start():
                continue
            # the match's span as spelled, and whether a reference lies in it.
            first, last = spans[m.start()][0], spans[m.end() - 1][1]
            if not [r for r in refs if first <= r[0] and r[1] <= last]:
                continue
            # each occurrence of each allowed text in the line as spelled.
            around = [t for t in texts for q in range(len(line) + 1)
                      if line[q:q + len(t)] == t and q <= first and last <= q + len(t)]
            if not around:
                return what
    return None
# the gate home's lists, in the form that the gate builds from its files, as
# in the comparison above.
compiled = {}
def keyword_pattern(keyword):
    if ('keyword', keyword) not in compiled:
        compiled[('keyword', keyword)] = re.compile(keyword, re.IGNORECASE)
    return compiled[('keyword', keyword)]
def folder_pattern(folder):
    if ('folder', folder) not in compiled:
        compiled[('folder', folder)] = re.compile(EDGES[0] + re.escape(folder) + EDGES[1], re.IGNORECASE)
    return compiled[('folder', folder)]
def model_of(line, keywords, folders, allowed, rel):
    kinds = [(f'a match of {k!r}', keyword_pattern(k)) for k in keywords]
    kinds += [(f'the folder name {f!r}', folder_pattern(f)) for f in folders]
    return model_hit(line, kinds, [t for path, t in allowed if rel is not None and path == rel])
first_word, second_word = 'secret', 'plan'
# the generator, with its fixed seed: the lines of the decode comparison are
# drawn first, then the entries of the search comparison.
draw = random.Random(271828)
def dec(number, zeros=0, end=';'):
    return '&' + chr(35) + '0' * zeros + str(number) + end
def hexa(number, x='x', capital=False, end=';'):
    return '&' + chr(35) + x + format(number, 'X' if capital else 'x') + end
# the characters that are not ASCII, as in the list above (each written with
# chr() so that it can be seen).
WIDE = [chr(0x663), chr(0x966), chr(0xff13), chr(0x1d7d1), chr(0xb2), chr(0xff21), chr(0xdf), chr(0x212a), chr(0x130)]
CHARACTERS = [chr(n) for n in range(32, 127)] + [chr(9)] + WIDE
NUMBERS = [0, 1, 9, 45, 65, 150, 233, 0x663, 0xd800, 0x10ffff, 0x110000, 10 ** 12 - 1]
NAMES = ['amp', 'lt', 'gt', 'AMP', 'not', 'notit', 'zzz'] + ['amp' + 'z' * (n - 3) for n in (31, 32, 33)]
def piece():
    kind = draw.randrange(5)
    if kind == 0:
        return draw.choice(CHARACTERS)
    end = draw.choice((';', ''))
    if kind == 1:
        return dec(draw.choice(NUMBERS), draw.randrange(3), end)
    if kind == 2:
        return hexa(draw.choice(NUMBERS), draw.choice('xX'), draw.random() < 0.5, end)
    if kind == 3:
        return '&' + draw.choice(NAMES) + end
    return draw.choice(('&', '&' + chr(35), '&' + chr(35) + 'x'))
def pieces(most):
    return ''.join(piece() for _ in range(draw.randint(0, most)))
lines = [pieces(12) for _ in range(20000)]
# the name, spelled with each of its characters as itself or as a reference to
# it (a decimal or a hexadecimal one, or a named one where the decoder's table
# has a name for that character alone), and at least one reference. a
# reference with no semicolon is drawn only where the character after it in
# the name cannot lengthen it; the last character's reference has its
# semicolon.
name = first_word + '-' + second_word
NAMED = {}
for key, value in html.entities.html5.items():
    if key.endswith(';') and len(value) == 1:
        NAMED.setdefault(value, []).append(key)
DIGITS, HEX_DIGITS = '0123456789', '0123456789abcdefABCDEF'
def spell():
    while True:
        forms = [draw.choice(('itself', 'itself', 'decimal', 'hexadecimal', 'named')) for _ in name]
        forms = ['itself' if form == 'named' and c not in NAMED else form for form, c in zip(forms, name)]
        if set(forms) != {'itself'}:
            break
    out = []
    for k, (form, c) in enumerate(zip(forms, name)):
        after = None if k + 1 == len(name) else name[k + 1] if forms[k + 1] == 'itself' else '&'
        open_end = after is not None and draw.random() < 0.5
        if form == 'itself':
            out.append(c)
        elif form == 'decimal':
            out.append(dec(ord(c), draw.randrange(2), '' if open_end and after not in DIGITS else ';'))
        elif form == 'hexadecimal':
            out.append(hexa(ord(c), draw.choice('xX'), draw.random() < 0.5, '' if open_end and after not in HEX_DIGITS else ';'))
        else:
            out.append('&' + draw.choice(NAMED[c]))
    return ''.join(out)
def occurrences():
    # a line with the name once or twice, and the span of each occurrence as
    # spelled.
    spelling = spell()
    line = pieces(4)
    placed = [(len(line), len(line) + len(spelling))]
    line += spelling + pieces(4)
    roll = draw.randrange(6)
    if roll < 3:
        again = spelling
        while roll == 2 and again == spelling:
            again = spell()
        placed.append((len(line), len(line) + len(again)))
        line += again + pieces(4)
    return line, placed
def allowed_text(line, placed):
    s, e = draw.choice(placed)
    kind = draw.randrange(4)
    if kind == 0:
        return line[max(0, s + draw.randint(-2, 2)):max(0, e + draw.randint(-2, 2))]
    if kind == 1:
        return line[s:e]
    if kind == 2:
        a = draw.randint(0, len(line))
        return line[a:draw.randint(a, len(line))]
    for t in draw.sample([line[s:e] + c for c in '!?/'] + [c + line[s:e] for c in '!?/'], 6):
        if t not in line:
            return t
    return chr(126) * (len(line) + 1)
SECOND = [second_word, 's?' + name[1:], '(?<=-)', 'q', '[a-z]{2}', '[a-z]{3}']
def patterns_drawn():
    if draw.random() < 0.5:
        return [name]
    extra = draw.choice(SECOND)
    return [name, extra] if draw.random() < 0.5 else [extra, name]
# in the push check an entry also names the file that the call names (on
# about an eighth of the entries none) and the file of each allowed text (for
# about a sixth of them another file); and on about a sixth of the entries the
# name is a folder name, with a keyword that matches nothing.
own, elsewhere = 'handoff/one.txt', 'handoff/other.txt'
entries = []
for _ in range(10000):
    line, placed = occurrences()
    keywords, folders = patterns_drawn(), []
    if draw.randrange(6) == 0:
        keywords, folders = ['(?!)'], [name]
    allowed = [(elsewhere if draw.randrange(6) == 0 else own, allowed_text(line, placed))
               for _ in range(draw.randint(0, 3))]
    entries.append((line, keywords, folders, allowed, None if draw.randrange(8) == 0 else own))
# every number of NUMBERS (65, a capital letter, among them, which the list
# in words above leaves out) stands in the drawn lines at least once as a
# decimal reference and at least once as a hexadecimal one: a reference to
# that number, with any zeros in front, whose next character is a semicolon
# or is not a digit of its form. this reads the drawn lines only and draws
# nothing, so it changes no draw.
unseen = []
for number in NUMBERS:
    for form, seen in (('decimal', re.compile('&' + chr(35) + '0*' + str(number) + '(?![0-9])')),
                       ('hexadecimal', re.compile('&' + chr(35) + '[xX]0*' + format(number, 'x') + '(?![0-9a-fA-F])',
                                                  re.IGNORECASE))):
        if not any(seen.search(line) for line in lines):
            unseen.append(f'{number} as a {form} reference')
if unseen or not lines:
    print(f'the generator drew no reference to these numbers in these forms: {", ".join(unseen) or "(no line drawn)"}')
    sys.exit(1)
# the comparison of decode. each call gets five seconds.
current = None
def ring(signum, frame):
    print(f'the gate did not end inside 5 seconds, on the input {current!r}')
    sys.exit(1)
signal.signal(signal.SIGALRM, ring)
PARTS = ('the text', 'the spans of its characters', 'the spans of its references')
wrong, differ = [], []
for line in lines:
    want = model(line)
    if want[0] != html.unescape(line):
        wrong.append((line, want[0], html.unescape(line)))
    current = line
    try:
        signal.alarm(5)
        try:
            text, where, refs = decode(line)
        finally:
            signal.alarm(0)
        got = (text, list(where), list(refs))
    except Exception as error:
        differ.append((line, [('the call', 'it raised ' + repr(error), 'three results')]))
        continue
    parts = [(part, g, w) for part, g, w in zip(PARTS, got, want) if g != w]
    if parts:
        differ.append((line, parts))
if wrong:
    print(f'the model is wrong: its text differs from html.unescape for {len(wrong)} lines')
    for line, mine, theirs in wrong[:5]:
        print(f'  {line!r}: the model gives {mine!r}, html.unescape gives {theirs!r}')
print(f'compared decode on {len(lines)} drawn lines: {len(differ)} differ')
for line, parts in differ[:5]:
    for part, g, w in parts:
        print(f'  decode({line!r}): {part}: the gate gives {g!r}, the model gives {w!r}')
# the comparison of the search. each call gets five seconds.
missed = []
for line, keywords, folders, allowed, rel in entries:
    want = model_of(line, keywords, folders, allowed, rel)
    home = types.SimpleNamespace(patterns=[(k, keyword_pattern(k)) for k in keywords],
                                 folders=[(f, folder_pattern(f)) for f in folders], allowed=list(allowed))
    current = (line, keywords, folders, allowed, rel)
    try:
        signal.alarm(5)
        try:
            got = search(home, line, rel)
        finally:
            signal.alarm(0)
    except Exception as error:
        got = 'it raised ' + repr(error)
    if got != want:
        missed.append((line, keywords, folders, allowed, rel, got, want))
print(f'compared the search on {len(entries)} drawn entries: {len(missed)} differ')
for line, keywords, folders, allowed, rel, got, want in missed[:5]:
    print(f'  line {line!r}, keywords {keywords!r}, folder names {folders!r}, allowed texts {allowed!r}, '
          f'the file {rel!r}: the search gives {got!r}, the model gives {want!r}')
sys.exit(1 if wrong or differ or missed or not lines or not entries else 0)
EOF
}
check "the gate's decode and its decoded search give, for each line and entry that a generator draws at random from a wide set of pieces, what the models give" 0 "" random_model
# the same two comparisons once more, on inputs that a generator draws by
# generic operations, each of which stands for a whole class of input rather
# than for a piece that a list names: a character of any general category of
# Unicode but the surrogates, or of ASCII; a reference to such a code point,
# or to a number of a list of its own, in each form (decimal or hexadecimal, a
# small or a capital x, each hexadecimal digit small or capital, 0 to 3 zeros
# in front, with or without its semicolon); a named reference by any name of
# the decoder's table, whole or cut short, in its own case or in another; the
# start of a reference alone; the keyword spelled with each of its characters
# as itself or as a reference, each in its own case or in another; upper,
# lower or swapped case on a whole line, on one occurrence of the keyword, on
# an allowed text and on a keyword's text; the keyword one to four times on
# its line, in the same spelling, in another or in another case; on about one
# line in forty, filler around the line that makes it from 1 to 131072
# characters long; allowed texts of five kinds (a slice around an occurrence,
# a whole occurrence, another occurrence's spelling, a slice of the line, an
# occurrence with one character more), each as it is, in another case or with
# one character more at either end; more keywords beside the keyword; and, on
# some entries, a reference to a line feed, a space or a tab in place of one
# character of the keyword, with a keyword that has a space or a dot (for a
# line feed) or a line feed's escape in that place, so that a decoded line
# feed is told apart from a space or a tab. in the push check an entry also
# names the file that the call names (on some entries none), the file of each
# allowed text (on some, another file), and on some entries a folder name (the
# keyword, or its first word) in place of the keywords. the decode model is
# also compared with html.unescape on each drawn line. the seed is written
# here, and every input is drawn before the first call of the gate's code.
# before it compares, the generator's counts of what it drew are checked: each
# operation, each general category, each number of its list as a decimal and
# as a hexadecimal reference, and each value of each choice of a numeric
# reference's form; a count of 0 fails the comparison and names what was not
# drawn. each call of the gate's code gets five seconds. the comparison fails
# with exit 1, and never passes or skips, when a function cannot be taken,
# when a call raises or does not end, when a count is 0, when a list is empty,
# or when an input differs.
# generic_model: the gate gives what the models give for each such input.
generic_model() {
  python3 -I -B - "$GATE" <<'EOF'
import collections, html, html.entities, importlib.util, math, random, re, signal, sys, types, unicodedata
# decode and the search, taken from the gate's file as the comparison above
# takes them: the file is loaded as a module under a name of its own, not as
# the main one, so that it runs no command. anything that goes wrong here
# fails the comparison: it never passes without having compared.
try:
    spec = importlib.util.spec_from_file_location('gate_generic_check', sys.argv[1])
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    decode, search = loaded.decode, loaded.Home.decoded
    EDGES = loaded.EDGE_BEFORE, loaded.EDGE_AFTER
except Exception as error:
    print(f'decode and the decoded search cannot be taken from {sys.argv[1]}: {error!r}')
    sys.exit(1)
WHO = 'the gate'
# the model of decode, as in the comparisons above (a copy of it, kept here so
# that this case is one program of its own).
STRETCH = re.compile(r'&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)')
DECIMAL_FORM = re.compile('&' + chr(35) + '([0-9]+)(;?)')
def stretch_text(stretch):
    decimal = DECIMAL_FORM.fullmatch(stretch)
    if decimal is None:
        return html.unescape(stretch)
    number = decimal.group(1).lstrip('0') or '0'
    if len(number) > 7:
        return chr(0xFFFD)
    return html.unescape('&' + chr(35) + number + decimal.group(2))
def model(line):
    found = []
    for m in STRETCH.finditer(line):
        out = stretch_text(m.group())
        if out != m.group():
            found.append((m.start(), m.end(), out))
    pieces, spans, i = [], [], 0
    for start, end, out in found + [(len(line), len(line), '')]:
        while i < start:
            pieces.append(line[i])
            spans.append((i, i + 1))
            i += 1
        pieces.append(out)
        spans += [(start, end)] * len(out)
        i = end
    return ''.join(pieces), spans, [(start, end) for start, end, _ in found]
decoded = {}
def decoded_model(line):
    if line not in decoded:
        decoded[line] = model(line)
    return decoded[line]
# the model of the search, as in the comparison above. patterns: (what a hit
# names, the pattern), in the list's order; texts: the allowed texts of the file
# that the call names.
def model_hit(line, patterns, texts):
    text, spans, refs = decoded_model(line)
    if not refs:
        return None
    for what, pattern in patterns:
        for p in range(len(text) + 1):
            m = pattern.match(text, p)
            if m is None or m.end() == m.start():
                continue
            # the match's span as spelled, and whether a reference lies in it.
            first, last = spans[m.start()][0], spans[m.end() - 1][1]
            if not [r for r in refs if first <= r[0] and r[1] <= last]:
                continue
            # each occurrence of each allowed text in the line as spelled.
            around = [t for t in texts for q in range(len(line) + 1)
                      if line[q:q + len(t)] == t and q <= first and last <= q + len(t)]
            if not around:
                return what
    return None
# the gate home's lists, in the form that the gate builds from its files, as
# in the comparison above.
compiled = {}
def keyword_pattern(keyword):
    if ('keyword', keyword) not in compiled:
        compiled[('keyword', keyword)] = re.compile(keyword, re.IGNORECASE)
    return compiled[('keyword', keyword)]
def folder_pattern(folder):
    if ('folder', folder) not in compiled:
        compiled[('folder', folder)] = re.compile(EDGES[0] + re.escape(folder) + EDGES[1], re.IGNORECASE)
    return compiled[('folder', folder)]
def model_of(line, keywords, folders, allowed, rel):
    kinds = [(f'a match of {k!r}', keyword_pattern(k)) for k in keywords]
    kinds += [(f'the folder name {f!r}', folder_pattern(f)) for f in folders]
    return model_hit(line, kinds, [t for path, t in allowed if rel is not None and path == rel])
first_word, second_word = 'secret', 'plan'
# the generator, with its fixed seed: the lines of the decode comparison are
# drawn first, then the entries of the search comparison, all before the
# first call of the program's code.
draw = random.Random(314159)
# the characters at which a text is split into lines (str.splitlines): no
# line that the search is given holds one, so the entries never do. each is
# written with chr() so that it can be seen.
BREAKS = {chr(n) for n in (10, 11, 12, 13, 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029)}
# each code point of each general category of Unicode but the surrogates,
# by category; and the printable ASCII characters and a tab.
CATEGORIES = collections.defaultdict(list)
for n in range(0x110000):
    category = unicodedata.category(chr(n))
    if category != 'Cs':
        CATEGORIES[category].append(n)
CATEGORY_NAMES = sorted(CATEGORIES)
ASCII = [9] + list(range(32, 127))
NAMES = sorted(html.entities.html5)
# numbers that a reference is drawn to beside the drawn code points: the
# smallest, a tab, a line feed, a carriage return, a space, a hyphen, a
# capital and a small letter, the numbers that the decoder maps by a table of
# its own, a no-break space, an accented letter, a digit that is not ASCII, a
# surrogate, the replacement character, the last code point, one past it, and
# a number of twelve digits.
SPECIAL = [0, 1, 9, 10, 13, 32, 45, 65, 97, 128, 150, 159, 160, 233, 0x663, 0xd800, 0xfffd,
           0x10ffff, 0x110000, 10 ** 12 - 1]
# what was drawn: for each operation, the number of drawn inputs (a line, or
# an entry with its patterns and allowed texts) that it made or changed; for
# each choice of a numeric reference, the number of references with each
# value; and for each number of the special list, the references to it in
# each form.
made, forms, specials = collections.Counter(), collections.Counter(), collections.Counter()
here = set()
def did(operation):
    here.add(operation)
def input_done():
    made.update(here)
    here.clear()
def code_point(in_line):
    # in_line: the character goes into an entry, so it is never a line break.
    while True:
        if draw.random() < 0.45:
            n, how = draw.choice(ASCII), 'a character from ASCII'
        else:
            n, how = draw.choice(CATEGORIES[draw.choice(CATEGORY_NAMES)]), 'a character from a general category'
        if not (in_line and chr(n) in BREAKS):
            return n, how
def case(text, where):
    how = draw.choice(('upper', 'lower', 'swapped'))
    did(f'{how} case on {where}')
    return {'upper': str.upper, 'lower': str.lower, 'swapped': str.swapcase}[how](text)
def numeric(n):
    # a reference to the number n, each choice of its form drawn: decimal or
    # hexadecimal, a small or a capital x, each hexadecimal digit small or
    # capital, 0 to 3 zeros in front, with or without its semicolon.
    end = draw.choice((';', ''))
    zeros = draw.choice((0, 0, 1, 2, 3))
    forms['with its semicolon' if end else 'without its semicolon'] += 1
    forms[f'{zeros} zeros in front'] += 1
    if draw.random() < 0.5:
        forms['decimal'] += 1
        if n in SPECIAL:
            specials[(n, 'decimal')] += 1
        return '&' + chr(35) + '0' * zeros + str(n) + end
    x = draw.choice('xX')
    digits = ''.join(c.upper() if draw.random() < 0.5 else c for c in format(n, 'x'))
    forms['hexadecimal'] += 1
    forms['a small x' if x == 'x' else 'a capital x'] += 1
    if digits.upper() != digits.lower():
        forms['digits all small' if digits == digits.lower() else 'digits all capital' if digits == digits.upper()
              else 'digits small and capital'] += 1
    if n in SPECIAL:
        specials[(n, 'hexadecimal')] += 1
    return '&' + chr(35) + x + '0' * zeros + digits + end
def named():
    name = draw.choice(NAMES)
    if draw.random() < 0.2:
        name = name[:draw.randint(1, len(name))]
        did('a named reference cut short')
    else:
        did('a named reference, whole')
    if draw.random() < 0.15:
        name = case(name, 'the name of a named reference')
    return '&' + name
def piece(in_line):
    roll = draw.randrange(7)
    if roll in (0, 1):
        n, how = code_point(in_line)
        did(how)
        return chr(n)
    if roll == 2:
        if draw.random() < 0.6:
            did('a reference to a drawn code point')
            return numeric(code_point(in_line)[0])
        did('a reference to a number of the special list')
        return numeric(draw.choice(SPECIAL))
    if roll == 3:
        return named()
    if roll == 4:
        did('the start of a reference alone, or a semicolon')
        return draw.choice(('&', '&' + chr(35), '&' + chr(35) + 'x', '&' + chr(35) + 'X', ';'))
    if roll == 5:
        did('a run of letters, digits and hyphens')
        return ''.join(draw.choice('abcdefxyzABCDEFXYZ0123456789-') for _ in range(draw.randint(1, 4)))
    n, how = code_point(in_line)
    did(how)
    return case(chr(n), 'one character')
def pieces(most, in_line):
    out = ''.join(piece(in_line) for _ in range(draw.randint(0, most)))
    return ''.join(c for c in out if c not in BREAKS) if in_line else out
def padded(line, in_line, where):
    # on about one line in forty, filler pieces around it make the line from
    # 1 to 131072 characters long, drawn log-uniform. past 4096 characters of
    # filler its pieces stand again, in the same order (so that a long line
    # costs little to draw). the line, and the length of the filler in front
    # of it.
    if draw.random() >= 1 / 40:
        return line, 0
    need = int(math.exp(draw.uniform(0, math.log(131072)))) - len(line)
    filler, size = [], 0
    while size < min(need, 4096):
        p = piece(in_line)
        if in_line:
            p = ''.join(c for c in p if c not in BREAKS)
        filler.append(p)
        size += len(p)
    if 0 < size < need:
        filler = filler * (need // size + 1)
        size *= need // size + 1
        while filler and size - len(filler[-1]) >= need:
            size -= len(filler.pop())
    if filler:
        did(f'a long line, of {where}')
    cut = draw.randint(0, len(filler))
    front = ''.join(filler[:cut])
    return front + line + ''.join(filler[cut:]), len(front)
def spelled(text):
    # text with each of its characters as itself or as a numeric reference
    # to it, each character in another case on some draws; and how many
    # references. (no character of the name has a name in the decoder's
    # table: named references stand in the pieces around it.)
    out, refs = [], 0
    for c in text:
        form = draw.randrange(5)
        shown = c
        if draw.random() < 0.3:
            shown = c.swapcase()
            did('a character of the name in another case')
        if form < 2:
            did('a character of the name as itself')
            out.append(shown)
            continue
        refs += 1
        did('a character of the name as a numeric reference')
        out.append(numeric(ord(shown)))
    return ''.join(out), refs
def spell(text):
    while True:
        out, refs = spelled(text)
        if refs:
            return out
# a pattern that tells a decoded line feed from a space or a tab: on some
# entries one character of the name's first occurrence is a reference to a
# line feed, a space or a tab, and the pattern has, in its place, a literal
# space or a dot (for a line feed), or the escape of a line feed (for each).
BLANKS = {10: (' ', '.', '\\n'), 32: ('\\n',), 9: ('\\n',)}
BLANK_WORDS = {10: 'a line feed', 32: 'a space', 9: 'a tab', ' ': 'a space', '.': 'a dot', '\\n': "a line feed's escape"}
COUNTS = ('once', 'twice', 'three times', 'four times')
name = first_word + '-' + second_word
EXTRA = [second_word, 's?' + name[1:], '(?<=-)', 'q', '[a-z]{2}', '[a-z]{3}']
def patterns_drawn(blank):
    # the patterns of an entry: the name in its own case or in another (or,
    # with blank, the pattern that tells a decoded blank apart), and up to two
    # more, each a pattern of the list EXTRA or a short slice of the name,
    # before or after it.
    if blank:
        listed = [blank[0]]
        did(blank[1])
    elif draw.random() < 0.7:
        listed = [name]
        did("the name as a pattern's text")
    else:
        listed = [case(name, "a pattern's text")]
    for _ in range(draw.choice((0, 0, 1, 1, 2))):
        if draw.random() < 0.7:
            did('a pattern of the list beside the name')
            more = draw.choice(EXTRA)
        else:
            did('a short slice of the name as a pattern')
            a = draw.randrange(len(name) - 1)
            more = re.escape(name[a:a + draw.randint(2, 4)])
        listed.insert(draw.randint(0, len(listed)), more)
    return listed
lines = []
for _ in range(20000):
    line = pieces(16, False)
    if draw.random() < 0.1:
        line = case(line, 'a whole line')
    lines.append(padded(line, False, 'the lines of decode')[0])
    input_done()
entries = []
for _ in range(10000):
    line, placed, blank = pieces(4, True), [], None
    if draw.random() < 1 / 8:
        k, number = draw.randrange(1, len(name) - 1), draw.choice((10, 32, 9))
        left, right = spelled(name[:k])[0], spelled(name[k + 1:])[0]
        spelling = left + numeric(number) + right
        way = draw.choice(BLANKS[number])
        blank = (re.escape(name[:k]) + way + re.escape(name[k + 1:]),
                 f'a pattern with {BLANK_WORDS[way]} where the line has a reference to {BLANK_WORDS[number]}')
    else:
        spelling = spell(name)
    count = draw.choice((1, 1, 2, 2, 3, 4))
    did(f'the name {COUNTS[count - 1]} on its line')
    for k in range(count):
        roll = draw.randrange(4)
        if roll < 2 or k == 0:
            this = spelling
            if k:
                did('the name again in the same spelling')
        elif roll == 2:
            this = spell(name)
            did('the name again in another spelling')
        else:
            this = case(spelling, 'one occurrence of the name')
        placed.append((len(line), len(line) + len(this)))
        line += this + pieces(3, True)
    if draw.random() < 0.1:
        line = case(line, 'a whole line')
    line, front = padded(line, True, 'the entries')
    placed = [(s + front, e + front) for s, e in placed]
    texts = []
    for _ in range(draw.randint(0, 3)):
        s, e = draw.choice(placed)
        s, e = min(s, len(line)), min(e, len(line))
        roll = draw.randrange(5)
        if roll == 0:
            did('an allowed text: a slice around an occurrence')
            t = line[max(0, s + draw.randint(-3, 3)):max(0, e + draw.randint(-3, 3))]
        elif roll == 1:
            did('an allowed text: a whole occurrence')
            t = line[s:e]
        elif roll == 2:
            did("an allowed text: another occurrence's spelling")
            s2, e2 = draw.choice(placed)
            t = line[s2:e2]
        elif roll == 3:
            did('an allowed text: a random slice of the line')
            a = draw.randint(0, len(line))
            t = line[a:draw.randint(a, min(len(line), a + 80))]
        else:
            did('an allowed text: an occurrence with one character more')
            t = line[s:e] + chr(code_point(True)[0])
        change = draw.randrange(6)
        if change == 0:
            t = case(t, 'an allowed text')
        elif change == 1:
            did('an allowed text with one character more at its start')
            t = chr(code_point(True)[0]) + t
        elif change == 2:
            did('an allowed text with one character more at its end')
            t = t + chr(code_point(True)[0])
        else:
            did('an allowed text left as it is')
        texts.append(''.join(c for c in t if c not in BREAKS))
    # in the push check an entry also names the file that the call names (on
    # about an eighth of the entries none) and the file of each allowed text
    # (for about a sixth of them another file); and on about a sixth of the
    # entries the name, or its first word, is a folder name, with a keyword
    # that matches nothing.
    own, elsewhere = 'handoff/one.txt', 'handoff/other.txt'
    if draw.random() < 1 / 6:
        did('a folder name, with a keyword that matches nothing')
        listed, folders = ['(?!)'], [draw.choice((name, first_word))]
    else:
        listed, folders = patterns_drawn(blank), []
    allowed = []
    for t in texts:
        if draw.random() < 1 / 6:
            did('an allowed text for another file')
            allowed.append((elsewhere, t))
        else:
            allowed.append((own, t))
    rel = own
    if draw.random() < 1 / 8:
        did('a call that names no file')
        rel = None
    entries.append((line, listed, folders, allowed, rel))
    input_done()
# the counts of what was drawn: each must be above 0, or the generator did not
# draw what this case says that it draws.
WANT = ['a character from ASCII', 'a character from a general category', 'a reference to a drawn code point',
        'a reference to a number of the special list', 'a named reference, whole', 'a named reference cut short',
        'the start of a reference alone, or a semicolon', 'a run of letters, digits and hyphens',
        'a character of the name as itself', 'a character of the name as a numeric reference',
        'a character of the name in another case',
        'a long line, of the lines of decode', 'a long line, of the entries',
        'the name again in the same spelling', 'the name again in another spelling',
        'an allowed text left as it is', 'an allowed text with one character more at its start',
        'an allowed text with one character more at its end', "the name as a pattern's text",
        'a pattern of the list beside the name', 'a short slice of the name as a pattern',
        'a folder name, with a keyword that matches nothing', 'an allowed text for another file',
        'a call that names no file']
WANT += [f'{how} case on {where}' for how in ('upper', 'lower', 'swapped')
         for where in ('a whole line', 'one occurrence of the name', 'an allowed text', "a pattern's text",
                       'one character', 'the name of a named reference')]
WANT += [f'the name {c} on its line' for c in COUNTS]
WANT += ['an allowed text: ' + kind for kind in ('a slice around an occurrence', 'a whole occurrence',
                                                 "another occurrence's spelling", 'a random slice of the line',
                                                 'an occurrence with one character more')]
WANT += [f'a pattern with {BLANK_WORDS[way]} where the line has a reference to {BLANK_WORDS[number]}'
         for number, ways in BLANKS.items() for way in ways]
FORMS = ['decimal', 'hexadecimal', 'a small x', 'a capital x', 'with its semicolon', 'without its semicolon',
         'digits all small', 'digits all capital', 'digits small and capital'] + [f'{z} zeros in front' for z in range(4)]
characters = collections.Counter()
for text in lines + [x for line, listed, folders, allowed, rel in entries
                     for x in [line] + listed + folders + [t for path, t in allowed]]:
    characters.update(text)
categories = collections.Counter()
for c, k in characters.items():
    categories[unicodedata.category(c)] += k
counts = ([(f'the operation {w!r}', made[w]) for w in WANT]
          + [(f'the category {c}', categories[c]) for c in CATEGORY_NAMES]
          + [(f'the reference form {f!r}', forms[f]) for f in FORMS]
          + [(f'a {form} reference to {n}', specials[(n, form)]) for n in SPECIAL for form in ('decimal', 'hexadecimal')])
if not lines or not entries:
    print('a list of drawn inputs is empty')
    sys.exit(1)
print(f'drew {len(lines)} lines and {len(entries)} entries, the longest of {max(len(x) for x in lines + [e[0] for e in entries])} characters')
for what, k in counts:
    print(f'  {what}: {k}')
unmade = [what for what, k in counts if k == 0]
if unmade:
    print(f'the generator drew none of {len(unmade)} things that it must draw: {", ".join(unmade)}')
    sys.exit(1)
# the comparisons. each call gets five seconds.
def shown(x):
    x = ascii(x)
    return x if len(x) <= 400 else f'{x[:400]}... ({len(x)} characters as written)'
current = None
def ring(signum, frame):
    print(f'{WHO} did not end inside 5 seconds, on the input {shown(current)}; before it, '
          f'{len(differ)} drawn lines and {len(missed)} drawn entries differed')
    sys.exit(1)
signal.signal(signal.SIGALRM, ring)
PARTS = ('the text', 'the spans of its characters', 'the spans of its references')
wrong, differ, missed = [], [], []
for line in lines:
    want = model(line)
    try:
        theirs = html.unescape(line)
    except Exception as error:
        theirs = 'html.unescape raised ' + repr(error)
    if want[0] != theirs:
        wrong.append((line, want[0], theirs))
    current = line
    try:
        signal.alarm(5)
        try:
            text, where, refs = decode(line)
        finally:
            signal.alarm(0)
        got = (text, list(where), list(refs))
    except Exception as error:
        differ.append((line, 'the call', 'it raised ' + repr(error), 'three results'))
        continue
    parts = [(part, g, w) for part, g, w in zip(PARTS, got, want) if g != w]
    if parts:
        differ.append((line,) + parts[0])
if wrong:
    line, mine, theirs = wrong[0]
    print(f'the model of decode is wrong: its text differs from what html.unescape gives on {len(wrong)} of '
          f'{len(lines)} drawn lines; the first: {shown(line)}: the model gives {shown(mine)}, html.unescape gives {shown(theirs)}')
print(f'compared decode on {len(lines)} drawn lines: {len(differ)} differ')
if differ:
    line, part, g, w = differ[0]
    print(f'  the first: decode({shown(line)}): {part}: {WHO} gives {shown(g)}, the model gives {shown(w)}')
for line, keywords, folders, allowed, rel in entries:
    want = model_of(line, keywords, folders, allowed, rel)
    home = types.SimpleNamespace(patterns=[(k, keyword_pattern(k)) for k in keywords],
                                 folders=[(f, folder_pattern(f)) for f in folders], allowed=list(allowed))
    current = (line, keywords, folders, allowed, rel)
    try:
        signal.alarm(5)
        try:
            got = search(home, line, rel)
        finally:
            signal.alarm(0)
    except Exception as error:
        got = 'it raised ' + repr(error)
    if got != want:
        missed.append((line, keywords, folders, allowed, rel, got, want))
print(f'compared the search on {len(entries)} drawn entries: {len(missed)} differ')
if missed:
    line, keywords, folders, allowed, rel, got, want = missed[0]
    print(f'  the first: line {shown(line)}, keywords {shown(keywords)}, folder names {shown(folders)}, '
          f'allowed texts {shown(allowed)}, the file {shown(rel)}: the search gives {shown(got)}, the model gives {shown(want)}')
sys.exit(1 if wrong or differ or missed else 0)
EOF
}
check "the gate's decode and its decoded search give, for each line and entry that a generator draws by generic operations (any character, any reference, letter case, repetition, long lines), what the models give" 0 "" generic_model
# the text that the keywords are matched in is the whole of what
# html.unescape gives for the line, also after decode: each line of one text
# gets a keyword of its own that matches that line's whole decoded text and
# no other line's, and nothing in a line as it is spelled. (a comment group
# at the start of each keyword tells them apart in the output.) each line
# holds the two words with references between them: a line feed, a carriage
# return, a tab, a no-break space, a space, a reference that decodes to no
# character, a hyphen between two plain spaces, a hyphen in a line with a
# plain space at each end, a stretch that names nothing in front of the
# words, a name that the decoder reads by a shorter entry of its table, a
# hexadecimal reference and a named one side by side, and a hyphen with five
# thousand zeros in front of its number. the case has a gate home of its own,
# with those keywords and an empty projects folder. each decimal reference is
# built from its number.
exact_home="$WORK/exact-home"
mkdir -p "$exact_home" "$WORK/exact-projects" || exit 1
printf 'keywords keywords.txt\nprojects %s\n' "$WORK/exact-projects" >"$exact_home/gate.conf" || exit 1
python3 -I -B - "$WORK/exact.txt" "$exact_home/keywords.txt" <<'EOF' || exit 1
import sys
def dec(number):
    return '&' + chr(35) + str(number) + ';'
pairs = [
    ('secret' + dec(10) + 'plan', r'^secret\nplan\Z'),
    ('secret' + dec(13) + 'plan', r'^secret\rplan\Z'),
    ('secret' + dec(9) + 'plan', r'^secret\tplan\Z'),
    ('secret' + dec(160) + 'plan', r'^secret\xa0plan\Z'),
    ('secret' + dec(32) + 'plan', r'^secret\x20plan\Z'),
    ('secret' + dec(1) + 'plan', r'^secretplan\Z'),
    ('secret ' + dec(45) + ' plan', r'^secret\x20-\x20plan\Z'),
    (' secret' + dec(45) + 'plan ', r'^\x20secret-plan\x20\Z'),
    ('&zzz;secret' + dec(45) + 'plan', r'^&zzz;secret-plan\Z'),
    ('secret&notit;plan', r'^secret\xacit;plan\Z'),
    ('secret&' + chr(35) + 'X2d;&amp;plan', r'^secret-&plan\Z'),
    ('secret&' + chr(35) + '0' * 5000 + str(45) + ';plan', r'^secret-plan\Z'),
]
open(sys.argv[1], 'w', encoding='utf-8').write(''.join(line + '\n' for line, _ in pairs))
open(sys.argv[2], 'w', encoding='utf-8').write('# keywords\n' + ''.join(
    f'(?#k{k:02d}){pattern}\n' for k, (_, pattern) in enumerate(pairs, 1)))
EOF
# exact_lines: the text mode refuses that text with exit 1; for each line its
# output has exactly one line in a hit's form, with that line's number, its
# own keyword and the note; and it has no other line in a hit's form.
exact_lines() {
  local code
  PRIVACY_GATE_HOME="$exact_home" PRIVACY_GATE_READER="sh $WORK/reader.sh" python3 -I "$GATE" text "$WORK/exact.txt" >"$WORK/exact.out" 2>&1
  code=$?
  echo "the command exited $code"
  cat "$WORK/exact.out"
  [ "$code" -eq 1 ] || return 1
  python3 -I -B - "$WORK/exact.out" "$WORK/exact.txt" "$exact_home/keywords.txt" "$decoded" <<'EOF'
import re, sys
out, name, listed, note = sys.argv[1:5]
patterns = [p for p in open(listed, encoding='utf-8').read().splitlines() if not p.startswith('# ')]
hits = [l for l in open(out, encoding='utf-8', errors='replace').read().split('\n')
        if re.match(r'  .*?:[0-9]+: holds ', l)]
wrong = []
for k, pattern in enumerate(patterns, 1):
    mine = [h for h in hits if h.startswith(f'  {name}:{k}: ')]
    if mine != [f'  {name}:{k}: holds a match of {pattern!r}{note}']:
        wrong.append(f'line {k}: {mine!r}')
if len(hits) != len(patterns):
    wrong.append(f'{len(hits)} lines in a hit form for {len(patterns)} lines')
for w in wrong:
    print('  ' + w[:300])
sys.exit(1 if wrong or not patterns else 0)
EOF
}
check "each line's decoded text is the whole of what html.unescape gives for it: a keyword that matches only that whole text finds each line of a text, with the note" 0 "" exact_lines
# a decoded match is excused only by an occurrence of an allowed text in its
# own line as spelled that starts at or before the match's start and ends at
# or after its end, however long the allowed text is and on whichever line of
# the file it stands; it counts only when a reference lies wholly inside its
# span; and after a match that does not count, or that is excused, the search
# goes on one character after that match's start. these cases have a gate
# home of their own, with two keywords, an allowed text for each of their
# files and an empty projects folder, and each push names it.
span_home="$WORK/span-home"
mkdir -p "$span_home" "$WORK/span-projects" || exit 1
printf 'keywords keywords.txt\nallowed allowed.txt\nprojects %s\n' "$WORK/span-projects" >"$span_home/gate.conf" || exit 1
printf '# keywords\nsecret-plan\nxx\n' >"$span_home/keywords.txt" || exit 1
printf 'handoff/later.txt\tsecret%splan here\nhandoff/tail.txt\tplan here\nhandoff/short.txt\tsecret%spla\nhandoff/before.txt\tJane Secret-Plan\nhandoff/after.txt\tsecret-pl\nhandoff/step.txt\tx%s\n' \
  "$hyphen" "$hyphen" "$xref" >"$span_home/allowed.txt" || exit 1
span_push() { PRIVACY_GATE_HOME="$span_home" push; }
on spanlater && printf 'x\nsecret%splan here\n' "$hyphen" >"$pub/handoff/later.txt" && g add -- handoff/later.txt && commit "a note"
check "an allowed text that is longer than the keyword it spells with a reference excuses it, on a line that is not the first" 0 "" span_push
truth "  and the push reached the remote" on_remote spanlater
on spantail && put handoff/tail.txt "secret${hyphen}plan here" && commit "a note"
check "an allowed text that covers only the end of a keyword spelled with a reference, and goes on after it, does not excuse the keyword" 0 "" decoded_hit "handoff/tail.txt:1: holds a match of 'secret-plan'" span_push
truth "  and the push did not reach the remote" not_on_remote spantail
on spanshort && put handoff/short.txt "secret${hyphen}plan" && commit "a note"
check "  nor does one that covers all of it but its last character" 0 "" decoded_hit "handoff/short.txt:1: holds a match of 'secret-plan'" span_push
truth "  and the push did not reach the remote" not_on_remote spanshort
on spanbefore && put handoff/before.txt "a &lt; b by Jane Secret-Plan" && commit "a note"
check "an allowed name stays excused on a line whose only reference stands before it" 0 "" span_push
truth "  and the push reached the remote" on_remote spanbefore
on spanafter && put handoff/after.txt "see secret-plan&amp; there" && commit "a note"
check "a plain keyword that an allowed text covers in part gets no new hit from a reference directly after it" 0 "" span_push
truth "  and the push reached the remote" on_remote spanafter
on spanstep && put handoff/step.txt "x${xref}x" && commit "a note"
check "after an excused match, a match that starts one character later is still found" 0 "" decoded_hit "handoff/step.txt:1: holds a match of 'xx'" span_push
truth "  and the push did not reach the remote" not_on_remote spanstep
# a match with no character holds no reference: a keyword that matches only an
# empty text, at the end of a line's decoded text and nowhere in the line as
# spelled, adds no hit, and the gate ends. the text mode runs under a limit
# of its own here, so that a gate that never ends fails this case and does
# not hold the suite. the case has a gate home of its own, with that keyword.
empty_home="$WORK/empty-home"
mkdir -p "$empty_home" || exit 1
printf 'keywords keywords.txt\nprojects %s\n' "$WORK/span-projects" >"$empty_home/gate.conf" || exit 1
printf '# keywords\n(?<=-)\n' >"$empty_home/keywords.txt" || exit 1
printf 'see%s\n' "$hyphen" >"$WORK/empty.txt" || exit 1
empty_ends() { bounded 60 env PRIVACY_GATE_HOME="$empty_home" PRIVACY_GATE_READER="sh $WORK/reader.sh" python3 -I "$GATE" text "$WORK/empty.txt"; }
check "a keyword that matches only an empty text at the end of a decoded line adds no hit, and the gate ends" 0 "" empty_ends
truth "  and no traceback" untraced
# a commit's message names no file, so no allowed text excuses a decoded match
# in it: also not one whose entry names a file at the top of the repository
# whose path is the word that the gate's report uses for a message. the case
# has a gate home of its own, with that entry and an empty projects folder,
# and its push names it.
message_home="$WORK/message-home"
mkdir -p "$message_home" || exit 1
printf 'keywords keywords.txt\nallowed allowed.txt\nprojects %s\n' "$WORK/span-projects" >"$message_home/gate.conf" || exit 1
printf '# keywords\nsecret-plan\n' >"$message_home/keywords.txt" || exit 1
printf 'message\tsecret%splan\n' "$hyphen" >"$message_home/allowed.txt" || exit 1
message_push() { PRIVACY_GATE_HOME="$message_home" push; }
on msgnamed && put handoff/mn.txt "fine" && commit "see secret${hyphen}plan here"
check "an allowed text whose entry names a file called message does not excuse a decoded match in a commit's message" 0 "" decoded_hit "the commit message of $(g rev-parse HEAD | cut -c1-12), line 1: holds a match of 'secret-plan'" message_push
truth "  and the push did not reach the remote" not_on_remote msgnamed
# an allowed text excuses only itself, in its own letter case: a line that
# holds the keyword with its hyphen as a decimal reference, in capital
# letters, is one hit when the file's allowed text spells it in small letters
# with the same reference, and no hit when the allowed text spells it in the
# line's own capitals. and a long line is matched with its references decoded
# as a short one is: a line of 100000 letters, a space, then the keyword with
# its hyphen as a decimal reference is one hit, for that line. the cases have
# a gate home of their own, with that keyword, an allowed text for each of
# the first two files and an empty projects folder, and each push names it.
case_home="$WORK/case-home"
mkdir -p "$case_home" "$WORK/case-projects" || exit 1
printf 'keywords keywords.txt\nallowed allowed.txt\nprojects %s\n' "$WORK/case-projects" >"$case_home/gate.conf" || exit 1
printf '# keywords\nsecret-plan\n' >"$case_home/keywords.txt" || exit 1
printf 'handoff/small.txt\tsecret%splan\nhandoff/capital.txt\tSECRET%sPLAN\n' "$hyphen" "$hyphen" >"$case_home/allowed.txt" || exit 1
case_push() { PRIVACY_GATE_HOME="$case_home" push; }
on casesmall && put handoff/small.txt "see SECRET${hyphen}PLAN here" && commit "a note"
check "an allowed text in small letters does not excuse the keyword spelled with a reference in capital letters" 0 "" decoded_hit "handoff/small.txt:1: holds a match of 'secret-plan'" case_push
truth "  and the push did not reach the remote" not_on_remote casesmall
on casecapital && put handoff/capital.txt "see SECRET${hyphen}PLAN here" && commit "a note"
check "  but one in the keyword's own capitals, with the same reference, does" 0 "" case_push
truth "  and the push reached the remote" on_remote casecapital
on longline && put handoff/longline.txt "$(printf '%100000s' '' | tr ' ' x) secret${hyphen}plan" && commit "a note"
check "a keyword spelled with a reference at the end of a line of 100000 characters is found, with the note" 0 "" decoded_hit "handoff/longline.txt:1: holds a match of 'secret-plan'" case_push
truth "  and the push did not reach the remote" not_on_remote longline

# -- the names of the refs a push writes, and each header of a new commit: a
# push publishes them, so the reader reads them. a branch or a tag named for
# a private record (here a made-up record number, 9917, in the form that a
# branch named for a tracker's issue takes) is as public, once pushed, as a
# commit message that names it, and no keyword names it, so only the reader
# can judge it. so the reader reads the name of every ref the push writes (a
# branch, a lightweight tag, the ref an annotated tag is pushed under, a ref
# outside both), also when the push carries no new commit and no new tag;
# and every header of each new commit, a signature and a merge tag among
# them. the reader stand-in of these cases judges only the content between
# the prompt's two marker lines, and flags the record's number there. it
# keeps that content in the file it is given, so that a case can see what it
# read. before each private name of a branch or a tag, the same push under a
# clean name is read and passes: a gate whose approval left the names out of
# its key would then pass the private name on that approval, unread --
cat >"$WORK/ref-reader.py" <<'EOF'
import re, sys
prompt = sys.stdin.read()
marker = re.findall(r'^-{20} [0-9a-f]{16} -{20}$', prompt, re.M)
content = prompt.split(marker[0])[1] if len(marker) >= 2 else ''
with open(sys.argv[1], 'w', encoding='utf-8') as kept:
    kept.write(content)
# the number alone, not inside a longer run of hexadecimal digits (an
# object's name, a time), so that no object's name can flag it by chance.
if re.search(r'(?<![0-9a-f])9917(?![0-9a-f])', content):
    print('it names a private record')
    print('VERDICT: FINDINGS')
else:
    print('nothing private')
    print('VERDICT: CLEAN')
EOF
# rpush <refspec...>: a push read by that reader stand-in.
rpush() { PRIVACY_GATE_READER="python3 -I $WORK/ref-reader.py $WORK/ref-read" git -C "$pub" push -q origin "$@"; }
# rfresh <push options and refspecs...>: rpush, with no content kept from an
# earlier read; read_name <name>: the reader read that name in the content.
rfresh() { rm -f "$WORK/ref-read" && rpush "$@"; }
read_name() { [ -f "$WORK/ref-read" ] && grep -qF -- "$1" "$WORK/ref-read"; }
not_ref() { ! git -C "$remote" rev-parse -q --verify "$1" >/dev/null; }
on refmsg && put handoff/rm.txt "fine" && commit "a change for record 9917"
check "a private record's number in a commit message is refused by the reader" 1 "it names a private record" rpush HEAD:refs/heads/refmsg
truth "  and the push did not reach the remote" not_on_remote refmsg
on issue-9917-folder-entries && put handoff/rb.txt "fine" && commit "a change"
check "the same number only in the name of a pushed branch is refused by the reader" 1 "it names a private record" rpush HEAD:refs/heads/issue-9917-folder-entries
truth "  and the push did not reach the remote" not_on_remote issue-9917-folder-entries
on lighttag && put handoff/rt.txt "fine" && commit "a change" && g tag issue-9917-snapshot
# (a dry run, here and for the annotated tag below: what it carries stays off
# the remote, so the push of the private name carries it as new too.)
check "a lightweight tag with a clean name on a new commit passes, after a read" 0 "" rfresh --dry-run HEAD:refs/tags/clean-snapshot
truth "  and the reader read its name" read_name clean-snapshot
check "  and only in the name of a lightweight tag on a new commit" 1 "it names a private record" rpush refs/tags/issue-9917-snapshot
truth "  and the tag did not reach the remote" not_tag issue-9917-snapshot
g tag -a v9 -m "a release" main
check "an annotated tag pushed under a clean name passes, after a read" 0 "" rfresh --dry-run refs/tags/v9:refs/tags/clean-v9
truth "  and the reader read that name" read_name clean-v9
check "  and only in the name of the ref that an annotated tag is pushed under" 1 "it names a private record" rpush refs/tags/v9:refs/tags/issue-9917-v9
truth "  and the tag did not reach the remote" not_tag issue-9917-v9
check "a branch with a clean name that carries no new commit passes, after a read" 0 "" rfresh main:refs/heads/clean-name-copy
truth "  and the reader read its name" read_name clean-name-copy
check "  and only in the name of a branch that carries no new commit" 1 "it names a private record" rpush main:refs/heads/issue-9917-copy
truth "  and the branch did not reach the remote" not_on_remote issue-9917-copy
g tag issue-9917-main main
check "a lightweight tag with a clean name on a commit the remote has passes, after a read" 0 "" rfresh main:refs/tags/clean-main
truth "  and the reader read its name" read_name clean-main
check "  and only in the name of a lightweight tag on a commit the remote has" 1 "it names a private record" rpush refs/tags/issue-9917-main
truth "  and the tag did not reach the remote" not_tag issue-9917-main
check "  and only in the name of a ref outside the branches and the tags, with no new commit" 1 "it names a private record" rpush main:refs/review/issue-9917-draft
truth "  and the ref did not reach the remote" not_ref refs/review/issue-9917-draft
# a ref that a push deletes is not published, so neither the keyword list
# nor the reader reads its name: a push that deletes a ref whose name holds a
# keyword and the record's number, and writes a clean one, passes.
git -C "$remote" update-ref refs/heads/secretproject-9917-gone "$(g rev-parse main)" || exit 1
check "a push that deletes a ref whose name holds a keyword and the number, and writes a clean one, passes, after a read" 0 "" rfresh :refs/heads/secretproject-9917-gone main:refs/heads/clean-after-delete
truth "  and the reader read the name it writes" read_name clean-after-delete
truth "  and the ref is gone from the remote" not_on_remote secretproject-9917-gone
# a signed commit carries its signature in a header, and a merge of a signed
# tag copies the tag, its message with it, into a header of the merge commit.
# a stand-in signer writes each signature: an armored block with the comment
# line it is given (a signing tool can be set to add one).
cat >"$WORK/signer.sh" <<'EOF'
#!/bin/sh
cat >/dev/null
echo "[GNUPG:] SIG_CREATED D 1 8 00 1700000000 0000" >&2
printf -- '-----BEGIN PGP SIGNATURE-----\nComment: %s\n\nAAAA\n-----END PGP SIGNATURE-----\n' "${SIGN_COMMENT:-a stand-in}"
EOF
chmod +x "$WORK/signer.sh" || exit 1
signed() { g -c gpg.program="$WORK/signer.sh" -c user.signingkey=t@example.com "$@"; }
on signedcommit && put handoff/sc.txt "fine" && SIGN_COMMENT="record 9917" signed commit -q -S --no-verify -m "a signed change" || exit 1
check "the number only in a new commit's signature is refused by the reader" 1 "it names a private record" rpush HEAD:refs/heads/signedcommit
truth "  and the push did not reach the remote" not_on_remote signedcommit
on tagside && put handoff/ts.txt "fine" && commit "a side change" && signed tag -s v10 -m "a release for record 9917" &&
  on mergetag && put handoff/mt.txt "fine" && commit "a change" && signed merge -q --no-ff --no-verify -m "Merge a release" v10 || exit 1
check "a signed tag whose message names the number is refused by the reader" 1 "it names a private record" rpush refs/tags/v10
truth "  and the tag did not reach the remote" not_tag v10
check "  and so is a merge of it, pushed without the tag: the merge commit's merge tag holds that message" 1 "it names a private record" rpush HEAD:refs/heads/mergetag
truth "  and the push did not reach the remote" not_on_remote mergetag
# the keyword scan reads a new commit's other headers too, as it reads its
# message, since the reader is told that the scan has checked the keywords:
# a keyword in a signature's comment line, or in the message or the tagger
# of a tag that a merge holds, refuses the push. the public identity may
# tag, as it may commit.
on headsigned && put handoff/hs.txt "fine" && SIGN_COMMENT="for secretproject" signed commit -q -S --no-verify -m "a signed change" || exit 1
check "a keyword in a new commit's signature refuses the push" 1 "holds a match of 'secretproject'" push
truth "  as a hit in that header" grep -qF "the gpgsig header of commit" "$WORK/out"
truth "  and the push did not reach the remote" not_on_remote headsigned
on headtagside && put handoff/hts.txt "fine" && commit "a side change" && signed tag -s v13 -m "a release for secretproject" &&
  on headmerge && put handoff/hm.txt "fine" && commit "a change" && signed merge -q --no-ff --no-verify -m "Merge a release" v13 || exit 1
check "a keyword in the message of a tag that a merge commit holds refuses the push" 1 "holds a match of 'secretproject'" push
truth "  as a hit in that header" grep -qF "the mergetag header of commit" "$WORK/out"
truth "  and the push did not reach the remote" not_on_remote headmerge
on headtagger && put handoff/htt.txt "fine" && commit "a side change" &&
  GIT_COMMITTER_EMAIL=jane@secretproject.org signed tag -s v14 -m "a release" &&
  on headmergetagger && put handoff/hmt.txt "fine" && commit "a change" && signed merge -q --no-ff --no-verify -m "Merge a release" v14 || exit 1
check "a keyword in the tagger of a tag that a merge commit holds refuses the push" 1 "the tagger of the tag that commit" push
truth "  and the push did not reach the remote" not_on_remote headmergetagger
on headpublic && put handoff/hp.txt "fine" && commit "a side change" &&
  GIT_COMMITTER_NAME="Pub Lisher" GIT_COMMITTER_EMAIL="1+secretproject@users.noreply.example" signed tag -s v15 -m "a release" &&
  on headmergepublic && put handoff/hmp.txt "fine" && commit "a change" && signed merge -q --no-ff --no-verify -m "Merge a release" v15 || exit 1
check "but a merge of a tag that the public identity made passes" 0 "" push
truth "  and it reached the remote" on_remote headmergepublic
# a signature's encoded payload (its lines of base64 and the checksum line
# after them) is random text, and a short keyword can match a run of it by
# chance; nobody can change it but by signing again, and a merge that a
# forge signed cannot be signed again. so the keyword scan reads every line
# of a signature but those, and the reader reads all of it. the signature
# below is made up, in the form that a signing tool writes with no comment
# line: one of its payload lines holds the letters of a keyword.
printf '%s\n' wsBcBAABCAAQBQJlVxRbCRBTiRqh2YQvnAAAm4sIAFp0dK3eQyXgR7Hn0aWcLmT \
  vZc1SecretProjectQ8mWb+Lk2Td9fNw/hP4Ue6Ys0IaJrK5oGx7BqVzEu3Hd \
  N0tHq7Rk2Wm5Lp8Xy4Bz1Jc6Fv9Dg3Ks7Pq2Mr5Tw8Hn1Ye4Ub6Ic0Oa== \
  =Rf3k >"$WORK/payload" || exit 1
cat >"$WORK/plain-signer.sh" <<EOF
#!/bin/sh
cat >/dev/null
echo "[GNUPG:] SIG_CREATED D 1 8 00 1700000000 0000" >&2
printf -- '-----BEGIN PGP SIGNATURE-----\n\n'
cat "\${SIGN_PAYLOAD:-$WORK/payload}"
printf -- '-----END PGP SIGNATURE-----\n'
EOF
chmod +x "$WORK/plain-signer.sh" || exit 1
plainsigned() { g -c gpg.program="$WORK/plain-signer.sh" -c user.signingkey=t@example.com "$@"; }
on payloadsigned && put handoff/ps.txt "fine" && plainsigned commit -q -S --no-verify -m "a signed change" || exit 1
check "a new commit whose signature's payload holds a keyword's letters passes" 0 "" push
truth "  and it reached the remote" on_remote payloadsigned
truth "  and the reader read the signature whole" grep -qF "vZc1SecretProjectQ8mWb" "$WORK/reader-last"
# the checksum line too: a gate home whose keyword list holds one short
# keyword, which the checksum line of the signature below matches by chance.
mkdir -p "$WORK/shorthome" && printf 'keywords short.txt\nprojects %s\n' "$projects" >"$WORK/shorthome/gate.conf" &&
  printf '%s\n' '\bqz9\b' >"$WORK/shorthome/short.txt" &&
  printf '%s\n' wsBcBAABCAAQBQJlVxRbCRBTiRqh2YQvnAAAm4sIAFp0dK3eQyXgR7Hn0aWcLmT =+Qz9 >"$WORK/payload-short" || exit 1
on checksumsigned && put handoff/cs.txt "fine" && SIGN_PAYLOAD="$WORK/payload-short" plainsigned commit -q -S --no-verify -m "a signed change" || exit 1
check "and so does one whose signature's checksum line matches a short keyword" 0 "" env PRIVACY_GATE_HOME="$WORK/shorthome" git -C "$pub" push -q origin HEAD:refs/heads/checksumsigned
truth "  and it reached the remote" on_remote checksumsigned
on payloadtagside && put handoff/pts.txt "fine" && commit "a side change" && plainsigned tag -s v16 -m "a release" &&
  on payloadmerge && put handoff/pm.txt "fine" && commit "a change" && signed merge -q --no-ff --no-verify -m "Merge a release" v16 || exit 1
check "and so does a merge of a tag whose signature's payload holds them" 0 "" push
truth "  and it reached the remote" on_remote payloadmerge
on commenttagside && put handoff/cts.txt "fine" && commit "a side change" && SIGN_COMMENT="for secretproject" signed tag -s v17 -m "a release" &&
  on commentmerge && put handoff/cm.txt "fine" && commit "a change" && signed merge -q --no-ff --no-verify -m "Merge a release" v17 || exit 1
check "but a keyword in the comment line of the signature of a tag that a merge holds refuses the push" 1 "holds a match of 'secretproject'" push
truth "  as a hit in that header" grep -qF "the mergetag header of commit" "$WORK/out"
truth "  and the push did not reach the remote" not_on_remote commentmerge
on wordtagside && put handoff/wts.txt "fine" && commit "a side change" && signed tag -s v18 -m "Secretproject" &&
  on wordmerge && put handoff/wm.txt "fine" && commit "a change" && signed merge -q --no-ff --no-verify -m "Merge a release" v18 || exit 1
check "and so does a keyword that is a whole line of that tag's message, outside its signature" 1 "holds a match of 'secretproject'" push
truth "  as a hit in that header" grep -qF "the mergetag header of commit" "$WORK/out"
truth "  and the push did not reach the remote" not_on_remote wordmerge
# a signed tag that is itself pushed carries its signature at the end of its
# message, and the same holds there: the scan leaves out the payload alone.
plainsigned tag -s v21 -m "a release" main && rm -f "$WORK/reader-last" || exit 1
check "a pushed tag whose signature's payload holds a keyword's letters passes" 0 "" g push -q origin refs/tags/v21
truth "  and it reached the remote" git -C "$remote" cat-file -e refs/tags/v21
truth "  and the reader read the signature whole" grep -qF "vZc1SecretProjectQ8mWb" "$WORK/reader-last"
SIGN_COMMENT="for secretproject" signed tag -s v19 -m "a release" main || exit 1
check "but a keyword in the comment line of a pushed tag's signature refuses the push" 1 "the message of tag v19:3: holds a match of 'secretproject'" g push -q origin refs/tags/v19
truth "  and the tag did not reach the remote" not_tag v19
plainsigned tag -s v20 -m "a release
Secretproject" main || exit 1
check "and so does a keyword that is a whole line of the message, outside the signature" 1 "the message of tag v20:2: holds a match of 'secretproject'" g push -q origin refs/tags/v20
truth "  and the tag did not reach the remote" not_tag v20
# only a signature is left out, and only where git reads one: at the very end
# of the message. a block of another kind, and one with words after it, are
# the message's own text.
g tag -a v22 -m "a release
-----BEGIN PRIVATE NOTES-----
SecretProject
-----END PRIVATE NOTES-----" main || exit 1
check "and so does one inside a block of another kind that ends the message" 1 "the message of tag v22:3: holds a match of 'secretproject'" g push -q origin refs/tags/v22
truth "  and the tag did not reach the remote" not_tag v22
g tag -a v23 -m "a release
-----BEGIN PGP SIGNATURE-----
SecretProject
-----END PGP SIGNATURE-----
more of the message" main || exit 1
check "and so does one inside a signature's armor with words after it" 1 "the message of tag v23:3: holds a match of 'secretproject'" g push -q origin refs/tags/v23
truth "  and the tag did not reach the remote" not_tag v23
# a repository whose objects are named by SHA-256 signs a commit in a header
# named gpgsig-sha256; such a commit is made here by hand.
# rawsigned <armor header line, or ""> <branch>: a new commit on main, with a
# change, whose gpgsig-sha256 header holds the signature above with that line
# among its armor headers, set as the branch.
rawsigned() {
  local sha
  on "$2" && put "handoff/$2.txt" "fine" || return 1
  sha=$({
    printf 'tree %s\nparent %s\n' "$(g write-tree)" "$(g rev-parse main)"
    printf 'author t <t@example.com> 1700000000 +0000\ncommitter t <t@example.com> 1700000000 +0000\n'
    printf 'gpgsig-sha256 -----BEGIN PGP SIGNATURE-----\n'
    if [ -n "$1" ]; then printf ' %s\n' "$1"; fi
    printf ' \n'
    sed 's/^/ /' "$WORK/payload"
    printf ' -----END PGP SIGNATURE-----\n\na signed change\n'
  } | g hash-object -t commit -w --stdin) && g reset -q --hard "$sha"
}
rawsigned "" sha256payload || exit 1
check "a new commit whose gpgsig-sha256 signature's payload holds a keyword's letters passes" 0 "" push
truth "  and it reached the remote" on_remote sha256payload
rawsigned "Comment: for secretproject" sha256comment || exit 1
check "but a keyword in that signature's comment line refuses the push" 1 "holds a match of 'secretproject'" push
truth "  as a hit in that header" grep -qF "the gpgsig-sha256 header of commit" "$WORK/out"
truth "  and the push did not reach the remote" not_on_remote sha256comment
# the reader reads content in parts of at most the part size, each cut at
# the start of a section; the section of a commit's other headers is one, so
# many signed commits do not make one part many times that size. a stand-in
# reader keeps the size of each part it reads, as the gate cut it (the
# prompt puts a line break on each side of it).
cat >"$WORK/part-reader.py" <<'EOF'
import re, sys
prompt = sys.stdin.read()
marker = re.findall(r'^-{20} [0-9a-f]{16} -{20}$', prompt, re.M)
content = prompt.split(marker[0])[1] if len(marker) >= 2 else ''
with open(sys.argv[1], 'a', encoding='utf-8') as kept:
    kept.write(f'{len(content[1:-1].encode("utf-8"))}\n')
print('nothing private')
print('VERDICT: CLEAN')
EOF
# parts_within <size>: the stand-in read more than one part, and none larger
# than that size.
parts_within() {
  if [ "$(wc -l <"$WORK/part-sizes")" -gt 1 ] && ! awk -v cap="$1" '$1 > cap { found = 1 } END { exit !found }' "$WORK/part-sizes"; then
    return 0
  fi
  echo "  the sizes of the parts read: $(tr '\n' ' ' <"$WORK/part-sizes")"
  return 1
}
on manysigned || exit 1
long=$(printf 'a%.0s' $(seq 1000))
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  put "handoff/ms$i.txt" "fine $i" && SIGN_COMMENT="$long" signed commit -q -S --no-verify -m "a signed change $i" || exit 1
done
rm -f "$WORK/part-sizes"
check "twelve signed commits, each with a signature of about a thousand bytes, pass in parts of 3000 bytes" 0 "" env PRIVACY_GATE_CHUNK_BYTES=3000 PRIVACY_GATE_READER="python3 -I $WORK/part-reader.py $WORK/part-sizes" git -C "$pub" push -q origin HEAD:refs/heads/manysigned
truth "  and no part the reader read was larger than that" parts_within 3000

# -- replace refs: a replace ref (refs/replace/) makes git show one object in
# place of another, and a push sends the object itself, not what git shows
# for it. a replace ref is git's way to edit an unpushed commit without
# rewriting history, so it is a natural way to "clean" a commit that the gate
# refused. each case makes a change that the gate refuses, sees it refused
# (the control), hides it from git's reads behind a replace ref, and pushes
# or commits again: the gate reads the objects that are sent, so it refuses
# again, for each of the same reasons --
# an editor for git replace --edit: in the file it is given, it replaces each
# text of EDIT_FROM with the text at the same place in EDIT_TO (each a list
# split at "|"), and fails when a text is not there.
cat >"$WORK/edit.py" <<'EOF'
import os, sys
path = sys.argv[1]
text = open(path, encoding='utf-8').read()
for old, new in zip(os.environ['EDIT_FROM'].split('|'), os.environ['EDIT_TO'].split('|')):
    if old not in text:
        sys.exit(f'edit.py: no {old!r} in {path}')
    text = text.replace(old, new)
open(path, 'w', encoding='utf-8').write(text)
EOF
# edit <from> <to> <object>: git replace --edit, with that editor.
edit() { EDIT_FROM=$1 EDIT_TO=$2 GIT_EDITOR="python3 -I $WORK/edit.py" g replace --edit "$3"; }
# said <text>: the output that check kept of its command holds the text.
said() { grep -qF -- "$1" "$WORK/out"; }
# unreplace: every replace ref of the public checkout is deleted.
unreplace() { local r; for r in $(g replace -l); do g replace -d "$r" >/dev/null || return 1; done; }
# refused_for <short> <name>: a push of a commit (its name cut to 12
# characters) that holds the file notes/<name>.md off the list, a keyword in
# handoff/a.txt and a keyword in its message was refused for each of the
# three.
refused_for() {
  said "notes/$2.md: is not on the published list (first in commit $1)" &&
    said "handoff/a.txt:1: holds a match of 'secretproject' (in commit $1)" &&
    said "the commit message of $1, line 1: holds a match of 'ticket-[0-9]+'"
}
# refused_with_author <short> <name>: the same, and for a keyword in the
# commit's author.
refused_with_author() { refused_for "$1" "$2" && said "the author of commit $1"; }
# git replace <commit> <other commit>: the commit is shown as a clean one.
g checkout -q --detach main && put handoff/clean.txt "fine" && commit "a clean change" || exit 1
clean=$(g rev-parse HEAD)
on replaced && put handoff/a.txt "see secretproject here" && put notes/replaced.md "a note" &&
  GIT_AUTHOR_EMAIL=jane@secretproject.org g commit -q --no-verify -m "closes ticket-9001" || exit 1
short=$(g rev-parse HEAD | cut -c1-12)
check "a commit with a file off the list and keywords in a file, its message and its author refuses the push, with no replace ref" 1 "" push
truth "  for each of the four" refused_with_author "$short" replaced
g replace HEAD "$clean" || exit 1
check "  and still refuses it when a replace ref shows git a clean commit in its place" 1 "" push
truth "  for each of the four" refused_with_author "$short" replaced
truth "  and the push did not reach the remote" not_on_remote replaced
unreplace || exit 1
# git replace --edit on a commit: its message and its tree edited.
on edited && put handoff/a.txt "see secretproject here" && put notes/edited.md "a note" && commit "closes ticket-9002" || exit 1
short=$(g rev-parse HEAD | cut -c1-12)
check "a commit with a file off the list and keywords in a file and its message refuses the push, with no replace ref" 1 "" push
truth "  for each of the three" refused_for "$short" edited
edit "tree $(g rev-parse 'HEAD^{tree}')|closes ticket-9002" "tree $(g rev-parse 'main^{tree}')|a change" HEAD || exit 1
check "  and still refuses it when git replace --edit shows git its message and its tree edited" 1 "" push
truth "  for each of the three" refused_for "$short" edited
truth "  and the push did not reach the remote" not_on_remote edited
unreplace || exit 1
# git replace --graft: an earlier commit hidden from the history git shows.
on grafted && put handoff/a.txt "see secretproject here" && put notes/grafted.md "a note" && commit "closes ticket-9003" || exit 1
short=$(g rev-parse HEAD | cut -c1-12)
g rm -q notes/grafted.md && put handoff/a.txt "a" && put handoff/grafted.txt "fine" && commit "a clean change" || exit 1
check "an earlier commit with a file off the list and keywords in a file and its message refuses the push, with no replace ref" 1 "" push
truth "  for each of the three" refused_for "$short" grafted
g replace --graft HEAD main || exit 1
check "  and still refuses it when git replace --graft hides that commit from the history git shows" 1 "" push
truth "  for each of the three" refused_for "$short" grafted
truth "  and the push did not reach the remote" not_on_remote grafted
unreplace || exit 1
# git replace --edit on a file's content (a blob).
on blobedited && put handoff/a.txt "see secretproject here" && commit "a change" || exit 1
check "a keyword in a pushed file refuses the push, with no replace ref" 1 "handoff/a.txt:1: holds a match of 'secretproject'" push
edit secretproject everyone HEAD:handoff/a.txt || exit 1
check "  and still refuses it when git replace --edit shows git the file's content without it" 1 "handoff/a.txt:1: holds a match of 'secretproject'" push
truth "  and the push did not reach the remote" not_on_remote blobedited
unreplace || exit 1
# a replace ref on the published list's content: git shows a list that names
# the file.
on listreplaced && put notes/listed.md "a note" && commit "a note" || exit 1
check "a file off the published list refuses the push, with no replace ref" 1 "notes/listed.md: is not on the published list" push
wide=$( (g cat-file blob main:release/published-paths.txt && echo notes/) | g hash-object -w --stdin) || exit 1
g replace "$(g rev-parse main:release/published-paths.txt)" "$wide" || exit 1
check "  and still refuses it when a replace ref shows git a published list that names it" 1 "notes/listed.md: is not on the published list" push
truth "  and the push did not reach the remote" not_on_remote listreplaced
unreplace || exit 1
# the reader reads the commits that are sent: a commit whose message only the
# reader refuses, shown as a clean one.
on readerreplaced && put handoff/rr.txt "fine" && commit "FLAGME" || exit 1
check "a commit message the reader refuses refuses the push, with no replace ref" 1 "it names a private thing" push
g replace HEAD "$(g commit-tree "$(g rev-parse 'HEAD^{tree}')" -p main -m "a clean change")" || exit 1
check "  and still refuses it when a replace ref shows the reader a clean commit in its place" 1 "it names a private thing" push
truth "  and the push did not reach the remote" not_on_remote readerreplaced
unreplace || exit 1
# git replace --edit on an annotated tag: its message edited.
g tag -a v11 -m "a release for secretproject" main || exit 1
check "a keyword in an annotated tag's message refuses the push, with no replace ref" 1 "the message of tag v11:1: holds a match of 'secretproject'" g push -q origin refs/tags/v11
edit secretproject everyone v11 || exit 1
check "  and still refuses it when git replace --edit shows git the tag's message without it" 1 "the message of tag v11:1: holds a match of 'secretproject'" g push -q origin refs/tags/v11
truth "  and the tag did not reach the remote" not_tag v11
unreplace || exit 1
# a replace ref forced across kinds: an annotated tag shown as a commit, so
# that git calls the tag's own object a commit.
g tag -a v12 -m "a release for secretproject" main || exit 1
check "a keyword in another annotated tag's message refuses the push, with no replace ref" 1 "the message of tag v12:1: holds a match of 'secretproject'" g push -q origin refs/tags/v12
g replace -f "$(g rev-parse v12)" "$(g rev-parse main)" || exit 1
check "  and still refuses it when a forced replace ref shows git a commit in the tag's place" 1 "the message of tag v12:1: holds a match of 'secretproject'" g push -q origin refs/tags/v12
truth "  and the tag did not reach the remote" not_tag v12
unreplace || exit 1
# a signed commit's signature, hidden behind an unsigned copy of the commit.
on sigreplaced && put handoff/sr.txt "fine" && SIGN_COMMENT="for secretproject" signed commit -q -S --no-verify -m "a signed change" || exit 1
short=$(g rev-parse HEAD | cut -c1-12)
check "a keyword in a new commit's signature refuses the push, with no replace ref" 1 "the gpgsig header of commit $short" push
g replace HEAD "$(g commit-tree "$(g rev-parse 'HEAD^{tree}')" -p main -m "a signed change")" || exit 1
check "  and still refuses it when a replace ref shows git an unsigned copy of the commit in its place" 1 "the gpgsig header of commit $short" push
truth "  and the push did not reach the remote" not_on_remote sigreplaced
unreplace || exit 1
# a replace ref forced across kinds: a tree shown as a commit.
rawtree=$(printf '100644 blob %s\tnotes-private.md\n' "$(printf 'notes\n' | g hash-object -w --stdin)" | g mktree) || exit 1
check "a ref set to a tree refuses the push, with no replace ref" 1 "not a commit" g push -q origin "$rawtree:refs/tags/rawtree2"
g replace -f "$rawtree" main || exit 1
check "  and still refuses it when a forced replace ref shows git a commit in the tree's place" 1 "not a commit" g push -q origin "$rawtree:refs/tags/rawtree2"
truth "  and the ref did not reach the remote" not_tag rawtree2
unreplace || exit 1
# the commit check reads the files a commit changes against HEAD, and the
# published list as staged.
cunreplace() { local r; for r in $(c replace -l); do c replace -d "$r" >/dev/null || return 1; done; }
creset
before=$(c rev-parse HEAD)
c_unmade() { [ "$(c rev-parse HEAD)" = "$before" ]; }
cput notes/headreplaced.md "a note"
check "a commit that adds a file off the published list is refused, with no replace ref" 1 "notes/headreplaced.md" ccommit "a note"
c replace "$before" "$(c commit-tree "$(c write-tree)" -p "$before" -m "a note")" || exit 1
cput handoff/headreplaced.txt "fine"
check "  and still is when a replace ref shows git a HEAD that already holds the file" 1 "notes/headreplaced.md" ccommit "a note"
truth "  and the commit is not made" c_unmade
cunreplace && c reset -q --hard "$before" && c clean -q -fdx || exit 1
cput notes/listreplaced.md "a note"
check "a commit that adds another file off the published list is refused, with no replace ref" 1 "notes/listreplaced.md" ccommit "a note"
c replace "$(c rev-parse :release/published-paths.txt)" "$( (c cat-file blob :release/published-paths.txt && echo notes/) | c hash-object -w --stdin)" || exit 1
check "  and still is when a replace ref shows git a staged published list that names it" 1 "notes/listreplaced.md" ccommit "a note"
truth "  and the commit is not made" c_unmade
cunreplace && c reset -q --hard "$before" && c clean -q -fdx || exit 1

echo
if [ "$fails" -eq 0 ]; then echo "all privacy gate checks pass"; else echo "$fails privacy gate check(s) failed"; fi
[ "$fails" -eq 0 ]

#!/usr/bin/env python3
"""Render all report diagrams to PNG (graphviz + matplotlib). Light, flat, one accent."""
import os, subprocess, sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "out", "diagrams")
os.makedirs(OUT, exist_ok=True)
ACC = "#1F5FAD"; INK = "#2B2B2B"; MUTE = "#6B7280"; FILL = "#F5F7FA"; AFILL = "#EAF1FB"; LINE = "#9AA3AE"
FONT = "Helvetica"
plt.rcParams.update({"font.family": "sans-serif", "font.sans-serif": ["Arial", "DejaVu Sans"]})

def dot(name, src):
    p = os.path.join(OUT, name + ".dot")
    open(p, "w").write(src)
    subprocess.run(["dot", "-Tpng", "-Gdpi=200", p, "-o", os.path.join(OUT, name + ".png")], check=True)

# ---------------------------------------------------------------- architecture
dot("arsitektur", f'''digraph G {{
 graph [rankdir=TB, bgcolor=white, fontname="{FONT}", fontsize=11, nodesep=0.25, ranksep=0.42, pad=0.15, compound=true];
 node  [shape=box, style="rounded,filled", fillcolor="{FILL}", color="{LINE}", fontname="{FONT}", fontsize=10, fontcolor="{INK}", penwidth=1.0, margin="0.1,0.05"];
 edge  [color="{MUTE}", fontname="{FONT}", fontsize=8.5, fontcolor="{MUTE}", arrowsize=0.6, penwidth=1.0];
 owner [label="Pengguna\n(pemilik DID)", style="rounded", color="{INK}"];
 guardian [label="Pemegang guardian\n(orang / perangkat tepercaya)", style="rounded", color="{INK}"];
 subgraph cluster_dev {{ label=<<b>Perangkat pengguna</b> · rahasia hanya di sini>; style="rounded"; color="{ACC}"; penwidth=1.4; fontcolor="{ACC}"; fontsize=10.5;
   web [label="Aplikasi web\nReact 19 + Vite", fillcolor="{AFILL}", color="{ACC}"];
   lib [label="@sss/crypto: Shamir (secp256k1),\nMerkle, sealing X25519, DID", fillcolor="{AFILL}", color="{ACC}"];
   keys [label="kunci autentikasi · recovery\nsecret (memori) · kunci transport", fillcolor="{AFILL}", color="{ACC}"];
   {{rank=same; web; lib; keys}}
   web -> lib -> keys [arrowhead=none, style=dashed];
 }}
 subgraph cluster_srv {{ label=<<b>Server semi-tepercaya</b> · tidak memegang rahasia>; style="rounded"; color="{LINE}"; fontcolor="{INK}"; fontsize=10.5;
   nginx [label="nginx\nkonsol + proxy /api\n6 tx/menit"];
   api [label="Backend Python 3.12 / FastAPI\nchallenge EIP-712 · resolusi DID\nkotak share tersegel · tiket · audit"];
   gsvc [label="Layanan guardian g1..g5\n(simulasi; token per guardian)"];
   relayer [label="Relayer (web3.py)\nmembayar gas"];
   pg [label="PostgreSQL 16\nchallenges · sessions\nenvelopes · tickets · locks", shape=cylinder];
   {{rank=same; nginx; api; gsvc}}
   {{rank=same; relayer; pg}}
   nginx -> api;
   api -> gsvc [dir=both, style=dashed];
   api -> relayer [label="tx bertanda\ntangan"];
   api -> pg [dir=both, label="SQL"];
 }}
 subgraph cluster_chain {{ label=<<b>Hyperledger Besu 25.9.0</b> · QBFT · chainId 1337 · blok 2 s>; style="rounded"; color="{LINE}"; fontcolor="{INK}"; fontsize=10.5;
   v1 [label="Validator 1"]; v2 [label="Validator 2"]; v3 [label="Validator 3"]; v4 [label="Validator 4"];
   reg [label="DIDRegistry.sol\ndokumen DID · state machine pemulihan · event audit", fillcolor="{AFILL}", color="{ACC}"];
   {{rank=same; v1; v2; v3; v4}}
   v1 -> v2 -> v3 -> v4 [arrowhead=none, style=dotted];
   v2 -> reg [arrowhead=none, style=dashed]; v3 -> reg [arrowhead=none, style=dashed];
 }}
 {{rank=same; owner; guardian}}
 owner -> guardian [label="kode XXXX-XXXX\n(luar jalur)", style=dashed];
 owner -> web;
 web -> nginx [label="HTTP(S) JSON: tanda tangan,\nciphertext, kunci publik"];
 guardian -> gsvc [label="X-Guardian-Token\n+ kode"];
 relayer -> v1 [label="eth_sendRawTransaction"];
 api -> v4 [label="eth_call · eth_getLogs"];
}}''')

# ---------------------------------------------------------------- state machine
dot("state_machine", f'''digraph S {{
 graph [rankdir=TB, bgcolor=white, fontname="{FONT}", nodesep=0.6, ranksep=0.6, pad=0.25, compound=true];
 node [fontname="{FONT}", fontsize=12, fontcolor="{INK}", shape=box, style="rounded,filled", fillcolor="{FILL}", color="{LINE}", penwidth=1.2, margin="0.18,0.08"];
 edge [fontname="{FONT}", fontsize=10.5, color="{MUTE}", fontcolor="{INK}", arrowsize=0.8, penwidth=1.2];
 start [shape=circle, label="", width=0.22, fillcolor="{INK}", color="{INK}"];
 subgraph cluster_p {{ label=<<b>PENDING</b><br/><font point-size="10">permintaan terbuka; initiateRecovery berikutnya ditolak (RecoveryPending)</font>>; fontcolor="{ACC}"; fontsize=13; style="rounded"; color="{ACC}"; penwidth=1.6;
   lock [label="Timelock aktif\nrequestedAt ≤ now < executeAfter\nexecuteRecovery → TimelockActive", fillcolor="{AFILL}", color="{ACC}"];
   win  [label="Jendela eksekusi\nexecuteAfter ≤ now ≤ expiresAt", fillcolor="{AFILL}", color="{ACC}"];
   lock -> win [label="  recoveryDelay berlalu"];
 }}
 canc [label="CANCELLED\ncancelled = true"];
 exe  [label="EXECUTED\nexecuted = true; authKey, recoveryKey,\nshareRoot, threshold, shareCount\ndiganti; version++", penwidth=1.6, color="{INK}"];
 expd [label="EXPIRED (implisit)\nnow > expiresAt; eksekusi →\nRecoveryExpired; DID bebas untuk\npermintaan baru"];
 start -> lock [label="  initiateRecovery (siapa saja)\n  requestId = ++recoveryRequestCount\n  executeAfter = now + recoveryDelay\n  expiresAt = executeAfter + recoveryWindow"];
 lock -> canc [ltail=cluster_p, label="cancelRecovery (tanda tangan\nauthKey atau recoveryKey),\natau deactivate"];
 win -> exe [label="executeRecovery\n(tanda tangan recoveryKey,\nrequestId terbaru)"];
 win -> expd [label="tanpa eksekusi\nsampai expiresAt", style=dashed];
 {{rank=same; canc; exe; expd}}
}}''')

# ---------------------------------------------------------------- merkle tree (5 shares)
dot("merkle", f'''digraph M {{
 graph [rankdir=TB, bgcolor=white, nodesep=0.22, ranksep=0.4, pad=0.2, ordering=out];
 node [fontname="{FONT}", fontsize=11, fontcolor="{INK}", shape=box, style="rounded,filled", fillcolor="{FILL}", color="{LINE}", margin="0.12,0.06"];
 edge [color="{MUTE}", arrowsize=0.6, dir=back];
 root [label="shareRoot (32 byte), disimpan di DIDRegistry", fillcolor="{AFILL}", color="{ACC}", penwidth=1.6, fontcolor="{ACC}"];
 h1234 [label="H(H12, H34)"]; h5555 [label="H(H55, H55)"];
 h12 [label="H12 = H(L1, L2)"]; h34 [label="H34 = H(L3, L4)"]; h55 [label="H55 = H(L5, L5)"];
 l1 [label="L1"]; l2 [label="L2"]; l3 [label="L3"]; l4 [label="L4"]; l5 [label="L5"];
 s1 [label="share 1", shape=plaintext, style=""]; s2 [label="share 2", shape=plaintext, style=""]; s3 [label="share 3", shape=plaintext, style=""]; s4 [label="share 4", shape=plaintext, style=""]; s5 [label="share 5", shape=plaintext, style=""];
 root -> h1234; root -> h5555;
 h1234 -> h12; h1234 -> h34; h5555 -> h55;
 h12 -> l1; h12 -> l2; h34 -> l3; h34 -> l4; h55 -> l5;
 l1 -> s1; l2 -> s2; l3 -> s3; l4 -> s4; l5 -> s5;
 note [shape=plaintext, style="", fontsize=10, fontcolor="{MUTE}", label="Li = keccak256(indeks (1 byte) ‖ nilai share (32 byte))\nH(a, b) = keccak256(min(a, b) ‖ max(a, b)); simpul ganjil diduplikasi"];
 s3 -> note [style=invis];
}}''')

# ---------------------------------------------------------------- sequence diagrams (matplotlib)
def seq(name, parts, steps, width=7.4, row=0.34):
    n = len(parts)
    FS = 8.2
    heights = []
    for s in steps:
        lines = s[-1].count("\n") + 1 if s[0] in ("msg", "self", "note") else 1
        k = s[0]
        h = row * (0.95 + 0.45 * lines)
        if k == "self": h = row * (1.0 + 0.5 * lines)
        if k == "note": h = row * (0.6 + 0.48 * lines)
        if k == "div": h = row * 1.25
        heights.append(h)
    top = 0.85; total = top + sum(heights) + 0.25
    fig = plt.figure(figsize=(width, total))
    ax = fig.add_axes([0, 0, 1, 1]); ax.set_xlim(0, width); ax.set_ylim(total, 0); ax.axis("off")
    margin = 0.78
    xs = [margin + i * (width - 2 * margin) / (n - 1) for i in range(n)]
    X = dict(zip([p[0] for p in parts], xs))
    bb = dict(fc="white", ec="none", pad=0.6)
    for (key, label, accent), x in zip(parts, xs):
        ax.add_patch(FancyBboxPatch((x - 0.72, 0.1), 1.44, 0.56, boxstyle="round,pad=0.02,rounding_size=0.07",
                                    fc=AFILL if accent else FILL, ec=ACC if accent else LINE, lw=1.2))
        ax.text(x, 0.38, label, ha="center", va="center", fontsize=FS, color=ACC if accent else INK, weight="bold")
        ax.plot([x, x], [0.66, total - 0.1], color=LINE, lw=0.8, ls=(0, (4, 3)), zorder=0)
    y = top; num = 0
    for s, h in zip(steps, heights):
        k = s[0]
        if k == "msg":
            _, a, b, text, *opt = s
            dashed = "ret" in opt
            num += 1
            yy = y + h - row * 0.3
            xa, xb = X[a], X[b]
            ax.annotate("", xy=(xb, yy), xytext=(xa, yy),
                        arrowprops=dict(arrowstyle="-|>", color=MUTE if dashed else INK, lw=1.05,
                                        ls="--" if dashed else "-", shrinkA=0, shrinkB=0, mutation_scale=10))
            ax.text(min(xa, xb) + 0.1, yy - 0.05, f"{num}. {text}", ha="left", va="bottom", fontsize=FS,
                    color=MUTE if dashed else INK, linespacing=1.2, bbox=bb, zorder=2)
        elif k == "self":
            _, a, text = s
            num += 1
            x = X[a]; y0 = y + row * 0.3; y1 = y + h - row * 0.2
            last = x == max(xs)
            dx = -0.22 if last else 0.22
            ax.plot([x, x + dx, x + dx], [y0, y0, y1], color=INK, lw=1.0)
            ax.annotate("", xy=(x, y1), xytext=(x + dx, y1),
                        arrowprops=dict(arrowstyle="-|>", color=INK, lw=1.0, mutation_scale=9, shrinkA=0, shrinkB=0))
            ax.text(x + dx + (-0.08 if last else 0.08), (y0 + y1) / 2, f"{num}. {text}", ha="right" if last else "left",
                    va="center", fontsize=FS, color=INK, linespacing=1.2, bbox=bb, zorder=2)
        elif k == "note":
            _, a, b, text = s
            xa, xb = 0.08, width - 0.08
            ax.add_patch(FancyBboxPatch((xa, y + 0.05), xb - xa, h - 0.1, boxstyle="round,pad=0.0,rounding_size=0.04",
                                        fc="white", ec=ACC, lw=0.9, zorder=2))
            ax.text((xa + xb) / 2, y + h / 2, text, ha="center", va="center", fontsize=FS, color=ACC, linespacing=1.2, style="italic", zorder=3)
        elif k == "div":
            ax.plot([0.06, width - 0.06], [y + h * 0.6, y + h * 0.6], color=ACC, lw=0.8, zorder=1)
            ax.text(0.1, y + h * 0.6 - 0.04, s[1], ha="left", va="bottom", fontsize=FS + 0.4, color=ACC, weight="bold", bbox=bb, zorder=2)
        y += h
    fig.savefig(os.path.join(OUT, name + ".png"), dpi=220, facecolor="white")
    plt.close(fig)

P = [("D", "Perangkat pengguna\n(React + @sss/crypto)", True), ("A", "Backend FastAPI\n+ relayer", False),
     ("P", "PostgreSQL", False), ("C", "DIDRegistry\n(Besu QBFT)", False)]
seq("seq_registrasi", P, [
 ("self", "D", "buat kunci autentikasi secp256k1, DID acak\ndid:sss:0x<20 byte>, recovery secret s (skalar\nterpisah), share Shamir k-of-n, shareRoot Merkle"),
 ("msg", "D", "A", "POST /api/identity/prepare (parameter publik)"),
 ("msg", "A", "C", "eth_call registerDigest(didHash, authKey,\nrecoveryKey, shareRoot, k, n)"),
 ("msg", "C", "A", "digest (typehash ‖ parameter ‖ chainId ‖ registry)", "ret"),
 ("msg", "A", "D", "digest", "ret"),
 ("self", "D", "tanda tangani digest (EIP-191) dengan kunci autentikasi"),
 ("msg", "D", "A", "POST /api/identity/register (parameter + tanda tangan)"),
 ("msg", "A", "P", "kuota relayer per IP + relay_locks per DID"),
 ("msg", "A", "C", "register(...) dikirim relayer (relayer membayar gas)"),
 ("self", "C", "ecrecover == authKey?\nsimpan DIDDocument (version 1);\nemit DIDRegistered"),
 ("msg", "C", "A", "receipt (≈ 1 blok QBFT)", "ret"),
 ("msg", "A", "D", "201: DID terdaftar", "ret"),
 ("div", "Distribusi share acak (randomized sharing)"),
 ("msg", "D", "A", "GET /api/guardians (id + kunci publik X25519)"),
 ("self", "D", "acak pemetaan share→guardian (Fisher-Yates, CSPRNG);\nsegel tiap envelope (share + bukti Merkle) dengan\nX25519 + HKDF-SHA256 + ChaCha20-Poly1305"),
 ("msg", "D", "A", "POST /api/shares/deposit (n ciphertext,\nditandatangani kunci autentikasi, EIP-191)"),
 ("msg", "A", "P", "cek tanda tangan, jumlah envelope, root;\nsimpan ciphertext (guardian_envelopes)"),
 ("self", "D", "hapus set share plaintext dari perangkat (0 share tersisa)"),
])

P2 = [("D", "Perangkat pengguna", True), ("A", "Backend FastAPI\n(Portal Klinik / Pasar Digital)", False),
      ("P", "PostgreSQL", False), ("C", "DIDRegistry\n(Besu QBFT)", False)]
seq("seq_autentikasi", P2, [
 ("msg", "D", "A", "POST /api/auth/challenge {did, app = klinik}"),
 ("msg", "A", "C", "eth_call getDocument(keccak256(did)): DID ada dan aktif?"),
 ("msg", "A", "P", "simpan challenge: nonce 32 byte,\nissuedAt, expiresAt (TTL 120 s)"),
 ("msg", "A", "D", "typed data EIP-712: Login{did, app, nonce, issuedAt, expiresAt};\ndomain {name, version, chainId 1337, verifyingContract = registry}", "ret"),
 ("self", "D", "tanda tangani typed data dengan kunci autentikasi"),
 ("msg", "D", "A", "POST /api/auth/verify {challengeId, signature}"),
 ("msg", "A", "P", "SELECT … FOR UPDATE: ada? belum\ndipakai? belum kedaluwarsa?"),
 ("msg", "A", "C", "eth_call getDocument: ambil authKey terbaru"),
 ("self", "A", "pulihkan penanda tangan; == authKey?\nya → hapus challenge, buat sesi (TTL 900 s)"),
 ("msg", "A", "D", "200 {session token}   (tanpa transaksi; median 48 ms)", "ret"),
 ("div", "Aplikasi kedua dengan DID yang sama"),
 ("msg", "D", "A", "challenge baru untuk app = market → tanda tangan → verify → sesi kedua"),
 ("note", "D", "A", "tanda tangan untuk app = klinik dipakai di app = market → 401 bad_signature;\nchallenge dipakai ulang → 404; kedaluwarsa → 410"),
 ("msg", "D", "A", "GET /api/auth/session (tiap pemeriksaan sesi\nmembandingkan dengan authKey on-chain terbaru)"),
])

P3 = [("D", "Perangkat baru\n(pemilik)", True), ("A", "Backend FastAPI\n+ relayer", False),
      ("G", "Guardian\n(token sendiri)", False), ("C", "DIDRegistry\n(Besu QBFT)", False)]
seq("seq_pemulihan_a", P3, [
 ("self", "D", "buat authKey' baru, recovery secret s' baru,\nshare' dan shareRoot' baru"),
 ("msg", "D", "A", "POST /api/recovery/initiate (kunci publik baru)"),
 ("msg", "A", "C", "initiateRecovery(didHash, authKey', recoveryKey',\nshareRoot', k, n)"),
 ("msg", "C", "D", "RecoveryInitiated(requestId, executeAfter = now + recoveryDelay)", "ret"),
 ("div", "Tiket share dan persetujuan guardian"),
 ("self", "D", "buat kunci transport X25519 sementara;\nhitung kode verifikasi 40 bit secara lokal"),
 ("msg", "D", "A", "POST /api/recovery/tickets\n{did, requestId, transportKey}"),
 ("msg", "A", "D", "ticketId + kode XXXX-XXXX\n(ditolak perangkat bila berbeda)", "ret"),
 ("note", "D", "G", "pemilik membacakan kode kepada guardian melalui jalur lain (telepon / tatap muka)"),
 ("msg", "G", "A", "GET /api/guardian/tickets (X-Guardian-Token)"),
 ("msg", "G", "A", "POST /api/guardian/tickets/:id/approve (kode cocok)"),
 ("self", "A", "buka kunci guardian dengan token →\nbuka envelope → bungkus ulang share\nke kunci transport → simpan, buang kunci"),
 ("note", "G", "A", "langkah 8–10 diulang sampai ≥ k guardian menyetujui (median 24 ms per persetujuan)"),
])

seq("seq_pemulihan_b", P3, [
 ("msg", "D", "A", "POST /api/recovery/tickets/:id/shares"),
 ("msg", "A", "D", "k share terbungkus ulang, dipilih acak\ndari guardian yang menyetujui", "ret"),
 ("msg", "D", "A", "GET /api/did/:did"),
 ("msg", "A", "C", "eth_call getDocument"),
 ("msg", "A", "D", "shareRoot, recoveryKey, permintaan aktif", "ret"),
 ("self", "D", "buka kotak dengan kunci transport, verifikasi tiap share\nterhadap shareRoot, interpolasi Lagrange → s;\ncek address(s) == recoveryKey"),
 ("note", "D", "C", "menunggu timelock habis (20 s pada demo; 24–72 jam untuk produksi)"),
 ("msg", "D", "A", "POST /api/recovery/prepare → recoveryDigest"),
 ("self", "D", "tanda tangani digest dengan s (bukti\nkepemilikan); s tidak disimpan"),
 ("msg", "D", "A", "POST /api/recovery/execute (tanda tangan)"),
 ("msg", "A", "C", "executeRecovery(didHash, requestId, sig)"),
 ("self", "C", "cek requestId, timelock, expiresAt,\necrecover == recoveryKey; rotasi kunci,\nversion++; emit RecoveryExecuted\n+ KeyRotated"),
 ("msg", "C", "D", "receipt: kunci lama dan sesi yang dibukanya tidak berlaku lagi", "ret"),
 ("msg", "D", "A", "POST /api/shares/deposit (set share' baru,\nditandatangani authKey')"),
])

# ---------------------------------------------------------------- SSS illustration
import numpy as np
fig, ax = plt.subplots(figsize=(7.2, 3.6))
coef = [6.0, 3.1, -0.62]  # f(x) = 6 + 3.1x - 0.62x^2 (ilustrasi bilangan riil)
f = lambda x: coef[0] + coef[1] * x + coef[2] * x * x
xx = np.linspace(0, 5.6, 300)
ax.plot(xx, f(xx), color=ACC, lw=2)
for i in range(1, 6):
    ax.plot(i, f(i), "o", color="white", mec=ACC, mew=2, ms=8, zorder=3)
    ax.annotate(f"share {i}\n(x={i}, f({i}))", (i, f(i)), textcoords="offset points", xytext=(0, 10), ha="center", fontsize=7.5, color=INK)
ax.plot(0, f(0), "s", color=ACC, ms=8, zorder=3)
ax.annotate("rahasia s = f(0)", (0, f(0)), textcoords="offset points", xytext=(10, -14), fontsize=8, color=ACC, weight="bold")
ax.set_xlim(-0.3, 5.8); ax.set_ylim(0, 13)
for sp in ["top", "right"]: ax.spines[sp].set_visible(False)
for sp in ["left", "bottom"]: ax.spines[sp].set_color(LINE)
ax.tick_params(colors=MUTE, labelsize=8); ax.set_xlabel("x (indeks share)", fontsize=8.5, color=MUTE); ax.set_ylabel("f(x)", fontsize=8.5, color=MUTE)
ax.text(5.75, 1.0, "k = 3 → polinomial derajat 2\nn = 5 share; sembarang 3 titik\nmenentukan f, 2 titik tidak", ha="right", fontsize=8, color=INK)
fig.tight_layout(); fig.savefig(os.path.join(OUT, "sss_ilustrasi.png"), dpi=200, facecolor="white"); plt.close(fig)
print("diagrams ->", OUT)

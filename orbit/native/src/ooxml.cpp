#include "ooxml.h"

#include <QColor>
#include <QDir>
#include <QDomDocument>
#include <QFileInfo>
#include <QHash>
#include <QRegularExpression>
#include <QUrl>
#include <QVariantList>
#include <cmath>
#include <functional>
#include <private/qzipreader_p.h>

// ───────────────────────────── shared helpers ─────────────────────────────
namespace {

using El = QDomElement;

/** First child element with this local name (namespaces ignored). */
El C(const El &e, const char *local) {
    for (El n = e.firstChildElement(); !n.isNull(); n = n.nextSiblingElement())
        if (n.localName() == QLatin1String(local)) return n;
    return {};
}
/** Walks a path of local names: P(e, {"spPr", "xfrm", "off"}). */
El P(const El &e, std::initializer_list<const char *> path) {
    El cur = e;
    for (const char *p : path) {
        if (cur.isNull()) return {};
        cur = C(cur, p);
    }
    return cur;
}
QList<El> kids(const El &e, const char *local = nullptr) {
    QList<El> out;
    for (El n = e.firstChildElement(); !n.isNull(); n = n.nextSiblingElement())
        if (!local || n.localName() == QLatin1String(local)) out.append(n);
    return out;
}
/** Attribute by local name (w:val, r:embed, plain cx …). */
QString A(const El &e, const char *local) {
    if (e.isNull()) return {};
    const QDomNamedNodeMap m = e.attributes();
    for (int i = 0; i < m.count(); i++) {
        const QDomAttr a = m.item(i).toAttr();
        if (a.localName() == QLatin1String(local) || a.name() == QLatin1String(local)) return a.value();
    }
    return {};
}
bool has(const El &e, const char *local) {
    if (e.isNull()) return false;
    const QDomNamedNodeMap m = e.attributes();
    for (int i = 0; i < m.count(); i++) {
        const QDomAttr a = m.item(i).toAttr();
        if (a.localName() == QLatin1String(local) || a.name() == QLatin1String(local)) return true;
    }
    return false;
}
/** OOXML on/off property: <w:b/> is on, <w:b w:val="0|false|off"/> is off; absent = `def`. */
int toggle(const El &e, int def = -1) {
    if (e.isNull()) return def;
    const QString v = A(e, "val");
    return (v == QLatin1String("0") || v == QLatin1String("false") || v == QLatin1String("off")) ? 0 : 1;
}

struct Zip {
    QZipReader r;
    explicit Zip(const QString &path) : r(path) {}
    bool ok() const { return r.status() == QZipReader::NoError && r.isReadable(); }
    QByteArray read(const QString &name) { return r.fileData(name); }
    QDomDocument dom(const QString &name) {
        QDomDocument d;
        const QByteArray b = read(name);
        if (!b.isEmpty()) d.setContent(b, true);
        return d;
    }
};

QString dirOf(const QString &part) { const int i = part.lastIndexOf('/'); return i < 0 ? QString() : part.left(i + 1); }
QString relsOf(const QString &part) { return dirOf(part) + QStringLiteral("_rels/") + part.mid(part.lastIndexOf('/') + 1) + QStringLiteral(".rels"); }

struct Rel { QString target; QString type; bool external = false; };
QHash<QString, Rel> rels(Zip &z, const QString &part) {
    QHash<QString, Rel> out;
    const QDomDocument d = z.dom(relsOf(part));
    for (const El &r : kids(d.documentElement(), "Relationship")) {
        Rel rel;
        rel.type = A(r, "Type");
        rel.external = A(r, "TargetMode") == QLatin1String("External");
        const QString t = A(r, "Target");
        rel.target = rel.external ? t : (t.startsWith('/') ? t.mid(1) : QDir::cleanPath(dirOf(part) + t));
        out.insert(A(r, "Id"), rel);
    }
    return out;
}

QString esc(const QString &s) {
    QString o = s.toHtmlEscaped();
    o.replace(QStringLiteral("  "), QStringLiteral("&nbsp; "));
    return o;
}

/** A colour worth keeping in a calm reading view (not black, grey or "auto"). */
bool colourful(const QString &hex) {
    if (hex.size() != 6) return false;
    const QColor c(QLatin1Char('#') + hex);
    return c.isValid() && c.hsvSaturation() > 70 && c.value() > 60;
}

QString coreTitle(Zip &z) {
    const QDomDocument d = z.dom(QStringLiteral("docProps/core.xml"));
    return C(d.documentElement(), "title").text().trimmed();
}

QString toRoman(int n, bool upper) {
    static const int v[] = { 1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1 };
    static const char *s[] = { "m", "cm", "d", "cd", "c", "xc", "l", "xl", "x", "ix", "v", "iv", "i" };
    QString o;
    for (int i = 0; i < 13; i++) while (n >= v[i]) { o += QLatin1String(s[i]); n -= v[i]; }
    return upper ? o.toUpper() : o;
}
QString toLetters(int n, bool upper) {
    QString o;
    while (n > 0) { n--; o.prepend(QChar('a' + n % 26)); n /= 26; }
    return upper ? o.toUpper() : o;
}

// ───────────────────────────── Word (.docx) ─────────────────────────────
struct WStyle {
    QString name, basedOn;
    int level = -1;     // heading level (0 title, 7 subtitle), -1 none
    int bold = -1, italic = -1, sz = 0;
    QString numId, ilvl;
};

struct Docx {
    Zip &z;
    QString prefix;
    QHash<QString, Rel> rel;
    QHash<QString, WStyle> styles;
    QString defaultPara;
    int defaultSz = 22;
    QHash<QString, QString> numToAbstract;
    QHash<QString, QHash<int, QPair<QString, QString>>> lvls; // abstract → ilvl → (numFmt, lvlText)
    QHash<QString, QHash<int, int>> starts;
    QHash<QString, QVector<int>> counters;
    QVariantList blocks;
    QString text;

    explicit Docx(Zip &zip, const QString &p) : z(zip), prefix(p) {}

    void loadStyles() {
        const QDomDocument d = z.dom(QStringLiteral("word/styles.xml"));
        const El root = d.documentElement();
        const El dsz = P(root, { "docDefaults", "rPrDefault", "rPr", "sz" });
        if (!dsz.isNull()) defaultSz = A(dsz, "val").toInt();
        for (const El &s : kids(root, "style")) {
            WStyle st;
            const QString id = A(s, "styleId");
            st.name = A(C(s, "name"), "val").toLower();
            st.basedOn = A(C(s, "basedOn"), "val");
            static const QRegularExpression re(QStringLiteral("^heading ?([1-6])$"));
            const auto m = re.match(st.name);
            if (m.hasMatch()) st.level = m.captured(1).toInt();
            else if (st.name == QLatin1String("title")) st.level = 0;
            else if (st.name == QLatin1String("subtitle")) st.level = 7;
            const El ol = P(s, { "pPr", "outlineLvl" });
            if (st.level < 0 && !ol.isNull() && A(ol, "val").toInt() < 6) st.level = A(ol, "val").toInt() + 1;
            const El rpr = C(s, "rPr");
            st.bold = toggle(C(rpr, "b"));
            st.italic = toggle(C(rpr, "i"));
            st.sz = A(C(rpr, "sz"), "val").toInt();
            const El np = P(s, { "pPr", "numPr" });
            st.numId = A(C(np, "numId"), "val");
            st.ilvl = A(C(np, "ilvl"), "val");
            if (A(s, "type") == QLatin1String("paragraph") && A(s, "default") == QLatin1String("1")) defaultPara = id;
            styles.insert(id, st);
        }
        if (styles.contains(defaultPara) && styles[defaultPara].sz > 0) defaultSz = styles[defaultPara].sz;
    }
    void loadNumbering() {
        const QDomDocument d = z.dom(QStringLiteral("word/numbering.xml"));
        const El root = d.documentElement();
        for (const El &a : kids(root, "abstractNum")) {
            const QString id = A(a, "abstractNumId");
            for (const El &l : kids(a, "lvl")) {
                const int il = A(l, "ilvl").toInt();
                lvls[id][il] = { A(C(l, "numFmt"), "val"), A(C(l, "lvlText"), "val") };
                starts[id][il] = C(l, "start").isNull() ? 1 : A(C(l, "start"), "val").toInt();
            }
        }
        for (const El &n : kids(root, "num")) numToAbstract.insert(A(n, "numId"), A(C(n, "abstractNumId"), "val"));
    }

    // style chain lookups
    template <typename F> auto styleChain(const QString &id, F f) -> decltype(f(WStyle())) {
        QString cur = id;
        for (int guard = 0; guard < 12 && styles.contains(cur); guard++) {
            const WStyle &s = styles[cur];
            auto v = f(s);
            if (v != decltype(v)()) return v;
            cur = s.basedOn;
        }
        return decltype(f(WStyle()))();
    }
    int headingLevel(const QString &sid) {
        QString cur = sid;
        for (int g = 0; g < 12 && styles.contains(cur); g++) { if (styles[cur].level >= 0) return styles[cur].level; cur = styles[cur].basedOn; }
        return -1;
    }

    QString marker(const QString &numId, int ilvl) {
        const QString abs = numToAbstract.value(numId);
        if (abs.isEmpty() || numId == QLatin1String("0")) return {};
        const auto fmt = lvls.value(abs).value(ilvl, { QStringLiteral("bullet"), QString() });
        QVector<int> &cnt = counters[abs];
        if (cnt.size() < 9) cnt.resize(9);
        for (int i = 0; i < 9; i++) if (cnt[i] == 0) cnt[i] = 0;
        cnt[ilvl] = cnt[ilvl] == 0 ? starts.value(abs).value(ilvl, 1) : cnt[ilvl] + 1;
        for (int i = ilvl + 1; i < 9; i++) cnt[i] = 0;
        if (fmt.first == QLatin1String("bullet") || fmt.first.isEmpty()) {
            static const QString b[] = { QStringLiteral("•"), QStringLiteral("◦"), QStringLiteral("▪") };
            return b[ilvl % 3];
        }
        if (fmt.first == QLatin1String("none")) return {};
        QString t = fmt.second.isEmpty() ? QStringLiteral("%1.").arg(ilvl + 1).replace(QStringLiteral("%1"), QStringLiteral("%") + QString::number(ilvl + 1)) : fmt.second;
        for (int i = 0; i <= ilvl; i++) {
            const auto f = lvls.value(abs).value(i).first;
            const int n = qMax(1, cnt[i] == 0 ? starts.value(abs).value(i, 1) : cnt[i]);
            QString v = QString::number(n);
            if (f == QLatin1String("lowerLetter")) v = toLetters(n, false);
            else if (f == QLatin1String("upperLetter")) v = toLetters(n, true);
            else if (f == QLatin1String("lowerRoman")) v = toRoman(n, false);
            else if (f == QLatin1String("upperRoman")) v = toRoman(n, true);
            t.replace(QStringLiteral("%") + QString::number(i + 1), v);
        }
        return t;
    }

    struct Para {
        QString html, plain;
        QVariantList images;
        bool breakBefore = false, breakAfter = false;
        bool allBold = true;
        int runs = 0;
    };

    void run(const El &r, Para &p, const QString &pStyle, bool heading, const QString &href) {
        const El rpr = C(r, "rPr");
        const QString rs = A(C(rpr, "rStyle"), "val");
        int b = toggle(C(rpr, "b"));
        if (b < 0) b = styleChain(rs, [](const WStyle &s) { return s.bold + 1; }) - 1;
        if (b < 0) b = styleChain(pStyle, [](const WStyle &s) { return s.bold + 1; }) - 1;
        int i = toggle(C(rpr, "i"));
        if (i < 0) i = styleChain(rs, [](const WStyle &s) { return s.italic + 1; }) - 1;
        if (i < 0) i = styleChain(pStyle, [](const WStyle &s) { return s.italic + 1; }) - 1;
        const El u = C(rpr, "u");
        const bool und = !u.isNull() && A(u, "val") != QLatin1String("none");
        const bool strike = toggle(C(rpr, "strike")) == 1 || toggle(C(rpr, "dstrike")) == 1;
        const QString color = A(C(rpr, "color"), "val");
        int sz = A(C(rpr, "sz"), "val").toInt();
        if (!sz) sz = styleChain(pStyle, [](const WStyle &s) { return s.sz; });
        const QString va = A(C(rpr, "vertAlign"), "val");
        const bool caps = toggle(C(rpr, "caps")) == 1;
        // monospaced runs (code, ASCII diagrams) keep a monospaced face
        static const QRegularExpression monoRe(QStringLiteral("courier|consol|mono|menlo|code"), QRegularExpression::CaseInsensitiveOption);
        const bool mono = monoRe.match(A(C(rpr, "rFonts"), "ascii")).hasMatch() || monoRe.match(styles.value(pStyle).name).hasMatch();

        QString body;
        QString plain;
        for (El c = r.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) {
            const QString n = c.localName();
            if (n == QLatin1String("t") || n == QLatin1String("delText")) {
                if (n == QLatin1String("delText")) continue;
                const QString t = caps ? c.text().toUpper() : c.text();
                body += esc(t);
                plain += t;
            } else if (n == QLatin1String("tab") || n == QLatin1String("ptab")) {
                body += QStringLiteral("&nbsp;&nbsp;&nbsp;&nbsp;");
                plain += '\t';
            } else if (n == QLatin1String("br") || n == QLatin1String("cr")) {
                if (A(c, "type") == QLatin1String("page")) {
                    if (p.plain.trimmed().isEmpty() && plain.trimmed().isEmpty()) p.breakBefore = true; else p.breakAfter = true;
                } else { body += QStringLiteral("<br/>"); plain += '\n'; }
            } else if (n == QLatin1String("noBreakHyphen")) { body += QStringLiteral("-"); plain += '-'; }
            else if (n == QLatin1String("sym")) { const QChar ch(A(c, "char").toUInt(nullptr, 16)); body += esc(QString(ch)); plain += ch; }
            else if (n == QLatin1String("drawing") || n == QLatin1String("pict") || n == QLatin1String("object")) image(c, p);
            else if (n == QLatin1String("AlternateContent")) {
                const El ch = C(c, "Choice");
                const El d = !C(ch, "drawing").isNull() ? C(ch, "drawing") : P(c, { "Fallback", "pict" });
                if (!d.isNull()) image(d, p);
            }
        }
        if (body.isEmpty()) return;
        p.runs++;
        if (b != 1 && !plain.trimmed().isEmpty()) p.allBold = false;
        QStringList css;
        if (b == 1 && !heading) css << QStringLiteral("font-weight:600");
        if (i == 1) css << QStringLiteral("font-style:italic");
        if (und || strike) css << QStringLiteral("text-decoration:%1").arg(QStringList({ und ? QStringLiteral("underline") : QString(), strike ? QStringLiteral("line-through") : QString() }).join(' ').trimmed());
        if (colourful(color)) css << QStringLiteral("color:#") + color;
        if (!heading && sz > 0 && std::abs(sz - defaultSz) >= 2) css << QStringLiteral("font-size:@%1@").arg(qBound(0.6, double(sz) / defaultSz, 2.6), 0, 'f', 3);
        if (mono) css << QStringLiteral("font-family:'DM Mono',monospace");
        if (va == QLatin1String("superscript")) css << QStringLiteral("vertical-align:super");
        else if (va == QLatin1String("subscript")) css << QStringLiteral("vertical-align:sub");
        QString h = css.isEmpty() ? body : QStringLiteral("<span style=\"%1\">%2</span>").arg(css.join(';'), body);
        if (!href.isEmpty()) h = QStringLiteral("<a href=\"%1\">%2</a>").arg(href.toHtmlEscaped(), h);
        p.html += h;
        p.plain += plain;
    }

    void image(const El &host, Para &p) {
        // DrawingML: …/a:blip r:embed, size from wp:extent (EMU); VML: v:imagedata r:id
        std::function<El(const El &, const char *)> find = [&](const El &e, const char *name) -> El {
            for (El c = e.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) {
                if (c.localName() == QLatin1String(name)) return c;
                El f = find(c, name);
                if (!f.isNull()) return f;
            }
            return {};
        };
        El blip = find(host, "blip");
        QString rid = A(blip, "embed");
        double w = 0, h = 0;
        if (rid.isEmpty()) {
            const El im = find(host, "imagedata");
            rid = A(im, "id");
        }
        const El ext = find(host, "extent");
        if (!ext.isNull()) { w = A(ext, "cx").toDouble() / 12700.0; h = A(ext, "cy").toDouble() / 12700.0; }
        if (rid.isEmpty() || !rel.contains(rid)) return;
        const QString target = rel[rid].target;
        const QString suf = QFileInfo(target).suffix().toLower();
        if (suf == QLatin1String("emf") || suf == QLatin1String("wmf")) {
            p.images.append(QVariantMap { { "type", "image" }, { "src", QString() }, { "w", w }, { "h", h }, { "note", "A vector picture (EMF/WMF) that Orbit cannot show." } });
            return;
        }
        p.images.append(QVariantMap { { "type", "image" }, { "src", prefix + QString::fromUtf8(QUrl::toPercentEncoding(target, "/")) }, { "w", w }, { "h", h } });
    }

    void inline_(const El &e, Para &p, const QString &pStyle, bool heading, const QString &href) {
        for (El c = e.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) {
            const QString n = c.localName();
            if (n == QLatin1String("r")) run(c, p, pStyle, heading, href);
            else if (n == QLatin1String("hyperlink")) {
                QString h = href;
                const QString id = A(c, "id");
                if (rel.contains(id) && rel[id].external) h = rel[id].target;
                inline_(c, p, pStyle, heading, h);
            } else if (n == QLatin1String("ins") || n == QLatin1String("smartTag") || n == QLatin1String("fldSimple") || n == QLatin1String("customXml") || n == QLatin1String("bdo") || n == QLatin1String("dir"))
                inline_(c, p, pStyle, heading, href);
            else if (n == QLatin1String("sdt")) inline_(C(c, "sdtContent"), p, pStyle, heading, href);
        }
    }

    /** One w:p → blocks (text, then any pictures). `inCell` collects into html instead. */
    void paragraph(const El &pe, QVariantList &out) {
        const El ppr = C(pe, "pPr");
        const QString sid = A(C(ppr, "pStyle"), "val").isEmpty() ? defaultPara : A(C(ppr, "pStyle"), "val");
        const int lvl = headingLevel(sid);
        Para p;
        p.breakBefore = toggle(C(ppr, "pageBreakBefore")) == 1;
        inline_(pe, p, sid, lvl >= 0, QString());
        if (p.breakBefore) out.append(QVariantMap { { "type", "pagebreak" } });

        QString numId = A(P(ppr, { "numPr", "numId" }), "val");
        QString ilvl = A(P(ppr, { "numPr", "ilvl" }), "val");
        if (numId.isEmpty()) {
            numId = styleChain(sid, [](const WStyle &s) { return s.numId; });
            if (ilvl.isEmpty()) ilvl = styleChain(sid, [](const WStyle &s) { return s.ilvl; });
        }
        const QString jc = A(C(ppr, "jc"), "val");
        const QString align = jc == QLatin1String("center") ? QStringLiteral("center")
                            : (jc == QLatin1String("right") || jc == QLatin1String("end")) ? QStringLiteral("right")
                            : (jc == QLatin1String("both") || jc == QLatin1String("distribute")) ? QStringLiteral("justify") : QStringLiteral("left");
        const bool hasText = !p.plain.trimmed().isEmpty();

        if (hasText) {
            if (lvl >= 0) {
                out.append(QVariantMap { { "type", "h" }, { "level", lvl }, { "html", p.html }, { "text", p.plain } });
                text += p.plain + QStringLiteral("\n\n");
            } else if (!numId.isEmpty() && numId != QLatin1String("0")) {
                const int il = ilvl.toInt();
                const QString m = marker(numId, il);
                out.append(QVariantMap { { "type", "li" }, { "level", il }, { "marker", m }, { "html", p.html }, { "text", p.plain } });
                text += QString(il * 2, ' ') + m + ' ' + p.plain + '\n';
            } else {
                const QString sname = styles.value(sid).name;
                const bool quote = sname.contains(QLatin1String("quote"));
                out.append(QVariantMap { { "type", "p" }, { "html", p.html }, { "text", p.plain }, { "align", align }, { "quote", quote } });
                text += p.plain + QStringLiteral("\n\n");
            }
        } else if (p.images.isEmpty()) {
            if (!out.isEmpty() && out.last().toMap().value("type") != QLatin1String("space")) out.append(QVariantMap { { "type", "space" } });
        }
        for (const QVariant &im : p.images) { QVariantMap m = im.toMap(); m.insert("align", align); out.append(m); }
        if (p.breakAfter) out.append(QVariantMap { { "type", "pagebreak" } });
    }

    /** Cell / nested content flattened to html lines. */
    QString cellHtml(const El &tc, QString &plain, bool &bold) {
        QStringList lines;
        bold = true;
        bool any = false;
        for (El c = tc.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) {
            if (c.localName() == QLatin1String("p")) {
                QVariantList tmp;
                paragraph(c, tmp);
                for (const QVariant &v : tmp) {
                    const QVariantMap b = v.toMap();
                    const QString t = b.value("type").toString();
                    if (t == QLatin1String("li")) lines << esc(b.value("marker").toString()) + QStringLiteral("&nbsp;") + b.value("html").toString();
                    else if (t == QLatin1String("p") || t == QLatin1String("h")) lines << b.value("html").toString();
                    if (t != QLatin1String("space") && t != QLatin1String("pagebreak")) {
                        plain += (plain.isEmpty() ? QString() : QStringLiteral(" ")) + b.value("text").toString();
                        any = true;
                        if (!b.value("html").toString().contains(QLatin1String("font-weight:600")) && t != QLatin1String("h")) bold = false;
                    }
                }
            } else if (c.localName() == QLatin1String("tbl")) {
                for (const El &tr : kids(c, "tr")) {
                    QStringList cells;
                    for (const El &t2 : kids(tr, "tc")) { QString pl; bool bb; cells << cellHtml(t2, pl, bb); }
                    lines << cells.join(QStringLiteral(" · "));
                }
            }
        }
        if (!any) bold = false;
        return lines.join(QStringLiteral("<br/>"));
    }

    void table(const El &tbl, QVariantList &out) {
        QList<double> grid;
        double total = 0;
        for (const El &g : kids(C(tbl, "tblGrid"), "gridCol")) { const double w = qMax(1.0, A(g, "w").toDouble()); grid << w; total += w; }
        QVariantList cols;
        for (double w : grid) cols << w / total;
        QVariantList rows;
        int ri = 0;
        for (const El &tr : kids(tbl, "tr")) {
            QVariantList cells;
            bool allBold = true, allShaded = true;
            QStringList plainCells;
            for (const El &tc : kids(tr, "tc")) {
                const El pr = C(tc, "tcPr");
                const int span = qMax(1, A(C(pr, "gridSpan"), "val").toInt());
                const El vm = C(pr, "vMerge");
                const bool cont = !vm.isNull() && A(vm, "val") != QLatin1String("restart");
                const QString fill = A(C(pr, "shd"), "fill");
                const bool shaded = !fill.isEmpty() && fill != QLatin1String("auto") && fill.toUpper() != QLatin1String("FFFFFF");
                QString plain;
                bool bold = false;
                const QString html = cont ? QString() : cellHtml(tc, plain, bold);
                if (!bold) allBold = false;
                if (!shaded) allShaded = false;
                plainCells << plain;
                cells << QVariantMap { { "html", html }, { "span", span }, { "shade", shaded } };
            }
            const bool header = toggle(P(tr, { "trPr", "tblHeader" })) == 1 || (ri == 0 && (allBold || allShaded) && !cells.isEmpty());
            rows << QVariantMap { { "header", header }, { "cells", cells } };
            text += plainCells.join('\t') + '\n';
            ri++;
        }
        text += '\n';
        if (cols.isEmpty() && !rows.isEmpty()) {
            const int n = rows.first().toMap().value("cells").toList().size();
            for (int i = 0; i < n; i++) cols << 1.0 / n;
        }
        out.append(QVariantMap { { "type", "table" }, { "cols", cols }, { "rows", rows } });
    }

    void body(const El &b) {
        for (El c = b.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) {
            const QString n = c.localName();
            if (n == QLatin1String("p")) paragraph(c, blocks);
            else if (n == QLatin1String("tbl")) table(c, blocks);
            else if (n == QLatin1String("sdt")) body(C(c, "sdtContent"));
            else if (n == QLatin1String("customXml")) body(c);
        }
        while (!blocks.isEmpty() && (blocks.last().toMap().value("type") == QLatin1String("space") || blocks.last().toMap().value("type") == QLatin1String("pagebreak"))) blocks.removeLast();
    }
};

}  // namespace

QByteArray Ooxml::zipEntry(const QString &path, const QString &entry) {
    QZipReader r(path);
    return r.isReadable() ? r.fileData(entry) : QByteArray();
}

QVariantMap Ooxml::readDocx(const QString &path, const QString &imagePrefix) {
    Zip z(path);
    if (!z.ok()) return { { "error", "This document could not be opened." } };
    const QDomDocument doc = z.dom(QStringLiteral("word/document.xml"));
    if (doc.isNull()) return { { "error", QFileInfo(path).suffix().toLower() == QLatin1String("doc") ? "Old Word files (.doc) are not supported. Save it as .docx." : "This is not a Word document Orbit can read." } };
    Docx d(z, imagePrefix);
    d.rel = rels(z, QStringLiteral("word/document.xml"));
    d.loadStyles();
    d.loadNumbering();
    d.body(C(doc.documentElement(), "body"));
    return { { "title", coreTitle(z) }, { "blocks", d.blocks }, { "text", d.text.trimmed() } };
}

// ───────────────────────────── PowerPoint (.pptx) ─────────────────────────────
namespace {

constexpr double kDesignW = 960.0;

struct Part {
    QString name;
    QDomDocument doc;
    QHash<QString, Rel> rel;
    El root() const { return doc.documentElement(); }
    El tree() const { return P(root(), { "cSld", "spTree" }); }
};

struct Xf { double ox = 0, oy = 0, sx = 1, sy = 1; };   // group transform, EMU

struct Pptx {
    Zip &z;
    QString prefix;
    double cx = 9144000, cy = 6858000;  // slide size, EMU
    double pxPerPt = 1;                 // design px per point
    QHash<QString, QColor> scheme;
    QHash<QString, QString> clrMap;
    QHash<QString, Part> cache;
    QString text;

    Pptx(Zip &zip, const QString &p) : z(zip), prefix(p) {}

    Part &part(const QString &name) {
        if (!cache.contains(name)) {
            Part p;
            p.name = name;
            p.doc = z.dom(name);
            p.rel = rels(z, name);
            cache.insert(name, p);
        }
        return cache[name];
    }
    QString relOfType(const Part &p, const char *suffix) {
        for (auto it = p.rel.cbegin(); it != p.rel.cend(); ++it) if (it->type.endsWith(QLatin1String(suffix))) return it->target;
        return {};
    }

    double emuX(double v) const { return v / cx; }
    double emuY(double v) const { return v / cy; }
    double emuPx(double v) const { return v / 12700.0 * pxPerPt; }

    // ── colour
    QColor schemeColour(QString v) {
        if (clrMap.contains(v)) v = clrMap[v];
        if (v == QLatin1String("phClr")) v = QStringLiteral("accent1");
        return scheme.value(v, QColor(Qt::black));
    }
    /** Colour from an element holding a colour choice (srgbClr, schemeClr, sysClr, prstClr). */
    QColor colour(const El &holder, bool *ok = nullptr) {
        if (ok) *ok = false;
        if (holder.isNull()) return {};
        for (El c = holder.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) {
            const QString n = c.localName();
            QColor col;
            if (n == QLatin1String("srgbClr")) col = QColor(QLatin1Char('#') + A(c, "val"));
            else if (n == QLatin1String("schemeClr")) col = schemeColour(A(c, "val"));
            else if (n == QLatin1String("sysClr")) col = QColor(QLatin1Char('#') + (A(c, "lastClr").isEmpty() ? QStringLiteral("000000") : A(c, "lastClr")));
            else if (n == QLatin1String("prstClr")) col = QColor(A(c, "val"));
            else if (n == QLatin1String("scrgbClr")) col = QColor::fromRgbF(A(c, "r").toDouble() / 100000, A(c, "g").toDouble() / 100000, A(c, "b").toDouble() / 100000);
            else continue;
            if (!col.isValid()) continue;
            for (El m = c.firstChildElement(); !m.isNull(); m = m.nextSiblingElement()) {
                const double v = A(m, "val").toDouble() / 100000.0;
                const QString mn = m.localName();
                if (mn == QLatin1String("lumMod") || mn == QLatin1String("lumOff")) {
                    float h, s, l, a;
                    col.getHslF(&h, &s, &l, &a);
                    l = mn == QLatin1String("lumMod") ? l * v : l + v;
                    col = QColor::fromHslF(h < 0 ? 0 : h, s, qBound(0.0f, l, 1.0f), a);
                } else if (mn == QLatin1String("tint")) {
                    col = QColor::fromRgbF(1 - (1 - col.redF()) * v, 1 - (1 - col.greenF()) * v, 1 - (1 - col.blueF()) * v, col.alphaF());
                } else if (mn == QLatin1String("shade")) {
                    col = QColor::fromRgbF(col.redF() * v, col.greenF() * v, col.blueF() * v, col.alphaF());
                } else if (mn == QLatin1String("alpha")) col.setAlphaF(v);
            }
            if (ok) *ok = true;
            return col;
        }
        return {};
    }
    static QString hex(const QColor &c) { return c.alpha() < 255 ? c.name(QColor::HexArgb) : c.name(QColor::HexRgb); }

    void loadTheme(const Part &master) {
        const QString t = relOfType(master, "/theme");
        const QDomDocument d = z.dom(t);
        const El cs = P(d.documentElement(), { "themeElements", "clrScheme" });
        for (El c = cs.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) {
            bool ok;
            const QColor col = colour(c, &ok);
            if (ok) scheme.insert(c.localName(), col);
        }
        const El cm = C(master.root(), "clrMap");
        const QDomNamedNodeMap m = cm.attributes();
        for (int i = 0; i < m.count(); i++) { const QDomAttr a = m.item(i).toAttr(); clrMap.insert(a.localName().isEmpty() ? a.name() : a.localName(), a.value()); }
    }

    // ── placeholders
    struct Ph { QString type, idx; bool is = false; };
    static Ph ph(const El &sp) {
        Ph p;
        El nv;
        for (El c = sp.firstChildElement(); !c.isNull(); c = c.nextSiblingElement()) if (c.localName().startsWith(QLatin1String("nv"))) { nv = c; break; }
        const El e = P(nv, { "nvPr", "ph" });
        if (e.isNull()) return p;
        p.is = true;
        p.type = A(e, "type");
        p.idx = A(e, "idx");
        return p;
    }
    static QString masterType(const QString &t) {
        if (t == QLatin1String("ctrTitle") || t == QLatin1String("title")) return QStringLiteral("title");
        if (t == QLatin1String("dt") || t == QLatin1String("ftr") || t == QLatin1String("sldNum")) return t;
        return QStringLiteral("body");
    }
    El findPh(const Part *p, const Ph &want, bool master) {
        if (!p) return {};
        El byType;
        const QString wt = want.type.isEmpty() ? QStringLiteral("body") : want.type;
        for (const El &sp : kids(p->tree(), "sp")) {
            const Ph h = ph(sp);
            if (!h.is) continue;
            const QString ht = h.type.isEmpty() ? QStringLiteral("body") : h.type;
            if (master) { if (masterType(ht) == masterType(wt)) return sp; continue; }
            if (!want.idx.isEmpty() && h.idx == want.idx) return sp;
            if (byType.isNull() && ht == wt) byType = sp;
        }
        return byType;
    }

    // ── text
    struct Ctx {
        QList<El> lst;          // lstStyle chain: shape, layout ph, master ph, master txStyles
        QList<El> bodyPr;       // bodyPr chain
        QColor fontRef;         // p:style fontRef colour (non-placeholder shapes)
        bool hasFontRef = false;
        bool bulletsDefault = false;
    };
    El lvl(const El &lst, int level) {
        const QByteArray n = QByteArray("lvl") + QByteArray::number(level + 1) + "pPr";
        return C(lst, n.constData());
    }
    El lvlProp(const Ctx &c, int level, const char *child) {
        for (const El &l : c.lst) { const El v = C(lvl(l, level), child); if (!v.isNull()) return v; }
        return {};
    }
    QString lvlAttr(const Ctx &c, int level, const char *attr) {
        for (const El &l : c.lst) { const El v = lvl(l, level); if (has(v, attr)) return A(v, attr); }
        return {};
    }
    QString bodyAttr(const Ctx &c, const char *attr) {
        for (const El &b : c.bodyPr) if (has(b, attr)) return A(b, attr);
        return {};
    }

    QString paragraphs(const El &txBody, const Ctx &c, QString &plain, double &firstPx) {
        double scale = 1;
        const El fit = P(txBody, { "bodyPr", "normAutofit" });
        if (has(fit, "fontScale")) scale = A(fit, "fontScale").toDouble() / 100000.0;
        QString html;
        bool first = true;
        firstPx = 0;
        QHash<int, int> autoNum;
        for (const El &p : kids(txBody, "p")) {
            const El ppr = C(p, "pPr");
            const int level = qBound(0, A(ppr, "lvl").toInt(), 8);
            QString algn = A(ppr, "algn");
            if (algn.isEmpty()) algn = lvlAttr(c, level, "algn");
            const QString align = algn == QLatin1String("ctr") ? QStringLiteral("center") : algn == QLatin1String("r") ? QStringLiteral("right") : algn == QLatin1String("just") ? QStringLiteral("justify") : QStringLiteral("left");
            const El defR = lvlProp(c, level, "defRPr");
            // bullet
            QString bullet;
            const bool buNone = !C(ppr, "buNone").isNull();
            El buChar = C(ppr, "buChar"), buAuto = C(ppr, "buAutoNum");
            if (!buNone && buChar.isNull() && buAuto.isNull()) {
                for (const El &l : c.lst) {
                    const El lv = lvl(l, level);
                    if (!C(lv, "buNone").isNull()) break;
                    if (!C(lv, "buChar").isNull()) { buChar = C(lv, "buChar"); break; }
                    if (!C(lv, "buAutoNum").isNull()) { buAuto = C(lv, "buAutoNum"); break; }
                }
            }
            if (!buNone && !buChar.isNull()) bullet = A(buChar, "char");
            else if (!buNone && !buAuto.isNull()) bullet = QString::number(++autoNum[level]) + QStringLiteral(".");
            if (bullet == QStringLiteral("\u00A7") || bullet == QStringLiteral("q") || bullet == QStringLiteral("Ø") || bullet == QStringLiteral("ü")) bullet = QStringLiteral("•"); // Wingdings glyphs
            // runs
            QString body, ptext;
            double maxPx = 0;
            auto runStyle = [&](const El &rpr, double &px) {
                double sz = A(rpr, "sz").toDouble();
                if (sz <= 0) sz = A(defR, "sz").toDouble();
                if (sz <= 0) sz = 1800;
                px = sz / 100.0 * pxPerPt * scale;
                int b = has(rpr, "b") ? (A(rpr, "b") == QLatin1String("1") || A(rpr, "b") == QLatin1String("true")) : (A(defR, "b") == QLatin1String("1"));
                int i = has(rpr, "i") ? (A(rpr, "i") == QLatin1String("1") || A(rpr, "i") == QLatin1String("true")) : (A(defR, "i") == QLatin1String("1"));
                const bool u = has(rpr, "u") && A(rpr, "u") != QLatin1String("none");
                bool ok = false;
                QColor col = colour(C(rpr, "solidFill"), &ok);
                if (!ok && c.hasFontRef) { col = c.fontRef; ok = true; }
                if (!ok) col = colour(C(defR, "solidFill"), &ok);
                if (!ok) col = schemeColour(QStringLiteral("tx1"));
                QStringList css { QStringLiteral("font-size:%1px").arg(qRound(px)), QStringLiteral("color:%1").arg(col.name()) };
                if (b) css << QStringLiteral("font-weight:600");
                if (i) css << QStringLiteral("font-style:italic");
                if (u) css << QStringLiteral("text-decoration:underline");
                return css.join(';');
            };
            for (El r = p.firstChildElement(); !r.isNull(); r = r.nextSiblingElement()) {
                const QString n = r.localName();
                if (n == QLatin1String("r") || n == QLatin1String("fld")) {
                    double px;
                    const QString st = runStyle(C(r, "rPr"), px);
                    maxPx = qMax(maxPx, px);
                    const QString t = C(r, "t").text();
                    body += QStringLiteral("<span style=\"%1\">%2</span>").arg(st, esc(t));
                    ptext += t;
                } else if (n == QLatin1String("br")) { body += QStringLiteral("<br/>"); ptext += '\n'; }
            }
            if (maxPx == 0) { double px; runStyle(C(p, "endParaRPr"), px); maxPx = px; }
            if (firstPx == 0) firstPx = maxPx;
            const double marL = emuPx(A(ppr, "marL").isEmpty() ? lvlAttr(c, level, "marL").toDouble() : A(ppr, "marL").toDouble());
            QString pre;
            if (!bullet.isEmpty() && !ptext.trimmed().isEmpty()) {
                QColor bc = schemeColour(QStringLiteral("tx1"));
                bool ok = false;
                const QColor bclr = colour(C(ppr, "buClr"), &ok);
                if (ok) bc = bclr;
                pre = QStringLiteral("<span style=\"font-size:%1px;color:%2\">%3</span>&nbsp;&nbsp;").arg(qRound(maxPx)).arg(bc.name(), esc(bullet));
            }
            const QString indent = !pre.isEmpty() ? QStringLiteral("margin-left:%1px;text-indent:-%2px;").arg(qRound(qMax(marL, maxPx * 1.1))).arg(qRound(maxPx * 1.1))
                                 : (marL > 0 ? QStringLiteral("margin-left:%1px;").arg(qRound(marL)) : QString());
            html += QStringLiteral("<p align=\"%1\" style=\"margin-top:%2px;margin-bottom:0px;%3\">%4%5</p>")
                        .arg(align).arg(qRound(first ? 0.0 : maxPx * 0.3)).arg(indent, pre, body.isEmpty() ? QStringLiteral("<span style=\"font-size:%1px\">&nbsp;</span>").arg(qRound(maxPx)) : body);
            plain += ptext + '\n';
            first = false;
        }
        return html;
    }

    // ── shapes
    struct Box { double x = 0, y = 0, w = 0, h = 0, rot = 0; bool flipH = false, flipV = false; bool ok = false; };
    Box xfrm(const El &x, const Xf &t) {
        Box b;
        if (x.isNull()) return b;
        const El off = C(x, "off"), ext = C(x, "ext");
        if (off.isNull() || ext.isNull()) return b;
        b.x = t.ox + A(off, "x").toDouble() * t.sx;
        b.y = t.oy + A(off, "y").toDouble() * t.sy;
        b.w = A(ext, "cx").toDouble() * t.sx;
        b.h = A(ext, "cy").toDouble() * t.sy;
        b.rot = A(x, "rot").toDouble() / 60000.0;
        b.flipH = A(x, "flipH") == QLatin1String("1");
        b.flipV = A(x, "flipV") == QLatin1String("1");
        b.ok = true;
        return b;
    }
    QVariantMap place(const Box &b) {
        return { { "x", emuX(b.x) }, { "y", emuY(b.y) }, { "w", emuX(b.w) }, { "h", emuY(b.h) }, { "rot", b.rot }, { "flipH", b.flipH }, { "flipV", b.flipV } };
    }

    struct Layers { Part *slide = nullptr, *layout = nullptr, *master = nullptr; };

    void shapeTree(const El &tree, const Xf &t, const Layers &L, Part *owner, bool skipPh, QVariantList &items, QString &plain, QString *title) {
        for (El e = tree.firstChildElement(); !e.isNull(); e = e.nextSiblingElement()) {
            const QString n = e.localName();
            if (n == QLatin1String("sp") || n == QLatin1String("cxnSp")) shape(e, t, L, owner, skipPh, items, plain, title);
            else if (n == QLatin1String("pic")) picture(e, t, owner, items);
            else if (n == QLatin1String("grpSp")) {
                const El x = P(e, { "grpSpPr", "xfrm" });
                Xf g = t;
                if (!x.isNull()) {
                    const El off = C(x, "off"), ext = C(x, "ext"), choff = C(x, "chOff"), chext = C(x, "chExt");
                    const double ecx = A(ext, "cx").toDouble(), ecy = A(ext, "cy").toDouble();
                    const double ccx = A(chext, "cx").toDouble(), ccy = A(chext, "cy").toDouble();
                    const double sx = ccx > 0 ? ecx / ccx : 1, sy = ccy > 0 ? ecy / ccy : 1;
                    g.sx = t.sx * sx;
                    g.sy = t.sy * sy;
                    g.ox = t.ox + (A(off, "x").toDouble() - A(choff, "x").toDouble() * sx) * t.sx;
                    g.oy = t.oy + (A(off, "y").toDouble() - A(choff, "y").toDouble() * sy) * t.sy;
                }
                shapeTree(e, g, L, owner, skipPh, items, plain, title);
            } else if (n == QLatin1String("graphicFrame")) frame(e, t, owner, items, plain);
            else if (n == QLatin1String("AlternateContent")) {
                const El ch = C(e, "Choice");
                shapeTree(ch.isNull() ? C(e, "Fallback") : ch, t, L, owner, skipPh, items, plain, title);
            }
        }
    }

    void shape(const El &sp, const Xf &t, const Layers &L, Part *owner, bool skipPh, QVariantList &items, QString &plain, QString *title) {
        const Ph h = ph(sp);
        if (h.is && skipPh) return;
        El lph, mph;
        if (h.is && owner == L.slide) { lph = findPh(L.layout, h, false); mph = findPh(L.master, lph.isNull() ? h : ph(lph), true); }
        else if (h.is && owner == L.layout) mph = findPh(L.master, h, true);
        // geometry: own xfrm, else the placeholder's on the layout, else on the master
        Box b = xfrm(P(sp, { "spPr", "xfrm" }), t);
        if (!b.ok) b = xfrm(P(lph, { "spPr", "xfrm" }), Xf());
        if (!b.ok) b = xfrm(P(mph, { "spPr", "xfrm" }), Xf());
        if (!b.ok) return;
        QVariantMap it = place(b);
        // fill and line
        const El spPr = C(sp, "spPr");
        const El style = C(sp, "style");
        QString geom = A(C(spPr, "prstGeom"), "prst");
        if (geom.isEmpty() && !C(spPr, "custGeom").isNull()) geom = QStringLiteral("rect");
        bool ok = false;
        QColor fill;
        if (!C(spPr, "solidFill").isNull()) fill = colour(C(spPr, "solidFill"), &ok);
        else if (!C(spPr, "gradFill").isNull()) {  // flat: the first stop
            fill = colour(P(spPr, { "gradFill", "gsLst", "gs" }), &ok);
        } else if (C(spPr, "noFill").isNull() && !style.isNull() && A(C(style, "fillRef"), "idx").toInt() > 0)
            fill = colour(C(style, "fillRef"), &ok);
        if (ok && fill.alpha() > 0) it.insert("fill", hex(fill));
        const El ln = C(spPr, "ln");
        bool lok = false;
        QColor line;
        if (C(ln, "noFill").isNull()) {
            if (!C(ln, "solidFill").isNull()) line = colour(C(ln, "solidFill"), &lok);
            else if (!style.isNull() && A(C(style, "lnRef"), "idx").toInt() > 0) line = colour(C(style, "lnRef"), &lok);
        }
        if (lok) {
            it.insert("line", hex(line));
            const double w = A(ln, "w").toDouble();
            it.insert("lineW", qMax(0.75, emuPx(w > 0 ? w : 12700)));
        }
        if (sp.localName() == QLatin1String("cxnSp") || geom == QLatin1String("line") || geom.contains(QLatin1String("Connector"))) geom = QStringLiteral("line");
        it.insert("geom", geom.isEmpty() ? QStringLiteral("rect") : geom);
        if (geom == QLatin1String("roundRect")) {
            const El gd = P(spPr, { "prstGeom", "avLst", "gd" });
            const double adj = gd.isNull() ? 0.16667 : A(gd, "fmla").section(' ', 1).toDouble() / 100000.0;
            it.insert("radius", adj);
        }
        // text
        const El tx = C(sp, "txBody");
        if (!tx.isNull()) {
            Ctx c;
            c.lst << C(tx, "lstStyle");
            c.bodyPr << C(tx, "bodyPr");
            if (!lph.isNull()) { c.lst << P(lph, { "txBody", "lstStyle" }); c.bodyPr << P(lph, { "txBody", "bodyPr" }); }
            if (!mph.isNull()) { c.lst << P(mph, { "txBody", "lstStyle" }); c.bodyPr << P(mph, { "txBody", "bodyPr" }); }
            if (L.master) {
                const El ts = C(L.master->root(), "txStyles");
                const QString mt = h.is ? masterType(h.type.isEmpty() ? QStringLiteral("body") : h.type) : QString();
                c.lst << C(ts, mt == QLatin1String("title") ? "titleStyle" : mt == QLatin1String("body") ? "bodyStyle" : "otherStyle");
            }
            if (!h.is && !style.isNull()) { c.fontRef = colour(C(style, "fontRef"), &c.hasFontRef); }
            QString ptext;
            double firstPx = 0;
            const QString html = paragraphs(tx, c, ptext, firstPx);
            if (!ptext.trimmed().isEmpty()) {
                it.insert("html", html);
                const QString anchor = bodyAttr(c, "anchor");
                it.insert("anchor", anchor.isEmpty() ? (h.is && masterType(h.type) == QLatin1String("title") ? QStringLiteral("ctr") : QStringLiteral("t")) : anchor);
                auto ins = [&](const char *a, double def) { const QString v = bodyAttr(c, a); return emuPx(v.isEmpty() ? def : v.toDouble()); };
                it.insert("insets", QVariantList { ins("lIns", 91440), ins("tIns", 45720), ins("rIns", 91440), ins("bIns", 45720) });
                it.insert("wrap", bodyAttr(c, "wrap") != QLatin1String("none"));
                if (bodyAttr(c, "vert") == QLatin1String("vert270")) it.insert("rot", it.value("rot").toDouble() - 90);
                plain += ptext;
                if (title && h.is && masterType(h.type) == QLatin1String("title") && title->isEmpty()) *title = ptext.trimmed().replace('\n', ' ');
            }
        }
        if (!it.contains("fill") && !it.contains("line") && !it.contains("html")) return;
        it.insert("type", "sp");
        items.append(it);
    }

    QString media(const Part *owner, const QString &rid) {
        if (!owner || !owner->rel.contains(rid)) return {};
        const QString target = owner->rel[rid].target;
        const QString suf = QFileInfo(target).suffix().toLower();
        if (suf == QLatin1String("emf") || suf == QLatin1String("wmf")) return {};
        return prefix + QString::fromUtf8(QUrl::toPercentEncoding(target, "/"));
    }

    void picture(const El &pic, const Xf &t, Part *owner, QVariantList &items) {
        const Box b = xfrm(P(pic, { "spPr", "xfrm" }), t);
        if (!b.ok) return;
        const QString src = media(owner, A(P(pic, { "blipFill", "blip" }), "embed"));
        QVariantMap it = place(b);
        it.insert("type", "pic");
        it.insert("src", src);
        const El geom = P(pic, { "spPr", "prstGeom" });
        it.insert("geom", A(geom, "prst"));
        items.append(it);
    }

    void frame(const El &gf, const Xf &t, Part *owner, QVariantList &items, QString &plain) {
        Q_UNUSED(owner)
        const Box b = xfrm(C(gf, "xfrm"), t);
        if (!b.ok) return;
        const El data = P(gf, { "graphic", "graphicData" });
        QVariantMap it = place(b);
        const El tbl = C(data, "tbl");
        if (!tbl.isNull()) {
            QVariantList cols;
            double total = 0;
            QList<double> ws;
            for (const El &g : kids(C(tbl, "tblGrid"), "gridCol")) { ws << A(g, "w").toDouble(); total += ws.last(); }
            for (double w : ws) cols << (total > 0 ? w / total : 0);
            QVariantList rows;
            double px = 0;
            for (const El &tr : kids(tbl, "tr")) {
                QVariantList cells;
                QStringList pc;
                for (const El &tc : kids(tr, "tc")) {
                    QStringList lines;
                    for (const El &p : kids(C(tc, "txBody"), "p")) {
                        QString l;
                        for (const El &r : kids(p)) if (r.localName() == QLatin1String("r") || r.localName() == QLatin1String("fld")) {
                            l += C(r, "t").text();
                            const double sz = A(C(r, "rPr"), "sz").toDouble();
                            if (sz > 0 && px == 0) px = sz / 100.0 * pxPerPt;
                        }
                        lines << l;
                    }
                    bool ok = false;
                    const QColor f = colour(P(tc, { "tcPr", "solidFill" }), &ok);
                    cells << QVariantMap { { "text", lines.join('\n') }, { "fill", ok ? hex(f) : QString() }, { "span", qMax(1, A(tc, "gridSpan").toInt()) }, { "merged", A(tc, "hMerge") == QLatin1String("1") || A(tc, "vMerge") == QLatin1String("1") } };
                    pc << lines.join(' ');
                }
                rows << QVariantMap { { "cells", cells }, { "h", emuY(A(tr, "h").toDouble()) } };
                plain += pc.join('\t') + '\n';
            }
            it.insert("type", "table");
            it.insert("cols", cols);
            it.insert("rows", rows);
            it.insert("fontPx", px > 0 ? px : 18 * pxPerPt);
            it.insert("accent", hex(schemeColour(QStringLiteral("accent1"))));
            it.insert("accentSoft", hex(QColor::fromRgbF(1 - (1 - schemeColour(QStringLiteral("accent1")).redF()) * 0.2, 1 - (1 - schemeColour(QStringLiteral("accent1")).greenF()) * 0.2, 1 - (1 - schemeColour(QStringLiteral("accent1")).blueF()) * 0.2)));
            it.insert("ink", hex(schemeColour(QStringLiteral("tx1"))));
            items.append(it);
            return;
        }
        const QString uri = A(data, "uri");
        it.insert("type", "placeholder");
        it.insert("label", uri.contains(QLatin1String("chart")) ? QStringLiteral("Chart") : uri.contains(QLatin1String("diagram")) ? QStringLiteral("Diagram") : QStringLiteral("Object"));
        items.append(it);
    }

    // ── background: slide, else layout, else master
    void background(const Layers &L, QVariantMap &slide) {
        for (Part *p : { L.slide, L.layout, L.master }) {
            if (!p) continue;
            const El bg = P(p->root(), { "cSld", "bg" });
            if (bg.isNull()) continue;
            const El pr = C(bg, "bgPr");
            bool ok = false;
            if (!pr.isNull()) {
                if (!C(pr, "solidFill").isNull()) { const QColor c = colour(C(pr, "solidFill"), &ok); if (ok) slide.insert("bg", hex(c)); }
                else if (!C(pr, "gradFill").isNull()) { const QColor c = colour(P(pr, { "gradFill", "gsLst", "gs" }), &ok); if (ok) slide.insert("bg", hex(c)); }
                else if (!C(pr, "blipFill").isNull()) { slide.insert("bgImage", media(p, A(P(pr, { "blipFill", "blip" }), "embed"))); ok = true; }
            } else {
                const El ref = C(bg, "bgRef");
                const QColor c = colour(ref, &ok);
                if (ok) slide.insert("bg", hex(c));
            }
            if (ok) return;
        }
        slide.insert("bg", hex(schemeColour(QStringLiteral("bg1"))));
    }
};

}  // namespace

QVariantMap Ooxml::readPptx(const QString &path, const QString &imagePrefix) {
    Zip z(path);
    if (!z.ok()) return { { "error", "This presentation could not be opened." } };
    Pptx x(z, imagePrefix);
    Part &pres = x.part(QStringLiteral("ppt/presentation.xml"));
    if (pres.doc.isNull()) return { { "error", QFileInfo(path).suffix().toLower() == QLatin1String("ppt") ? "Old PowerPoint files (.ppt) are not supported. Save it as .pptx." : "This is not a presentation Orbit can read." } };
    const El sz = C(pres.root(), "sldSz");
    if (!sz.isNull()) { x.cx = A(sz, "cx").toDouble(); x.cy = A(sz, "cy").toDouble(); }
    x.pxPerPt = kDesignW / (x.cx / 12700.0);
    QStringList slideParts;
    for (const El &s : kids(C(pres.root(), "sldIdLst"), "sldId")) {
        const QString rid = A(s, "id");
        if (pres.rel.contains(rid)) slideParts << pres.rel[rid].target;
    }
    QVariantList slides;
    bool themed = false;
    for (const QString &sp : slideParts) {
        Pptx::Layers L;
        L.slide = &x.part(sp);
        const QString lay = x.relOfType(*L.slide, "/slideLayout");
        L.layout = lay.isEmpty() ? nullptr : &x.part(lay);
        const QString mas = L.layout ? x.relOfType(*L.layout, "/slideMaster") : QString();
        L.master = mas.isEmpty() ? nullptr : &x.part(mas);
        if (!themed && L.master) { x.loadTheme(*L.master); themed = true; }
        QVariantMap slide;
        x.background(L, slide);
        QVariantList items;
        QString plain, title, junk;
        const bool showMaster = A(L.slide->root(), "showMasterSp") != QLatin1String("0");
        if (showMaster && L.master && (!L.layout || A(L.layout->root(), "showMasterSp") != QLatin1String("0")))
            x.shapeTree(L.master->tree(), Xf(), L, L.master, true, items, junk, nullptr);
        if (showMaster && L.layout) x.shapeTree(L.layout->tree(), Xf(), L, L.layout, true, items, junk, nullptr);
        x.shapeTree(L.slide->tree(), Xf(), L, L.slide, false, items, plain, &title);
        // speaker notes
        QString notes;
        const QString np = x.relOfType(*L.slide, "/notesSlide");
        if (!np.isEmpty()) {
            Part &n = x.part(np);
            for (const El &s : kids(n.tree(), "sp")) {
                const auto h = Pptx::ph(s);
                if (!h.is || h.type != QLatin1String("body")) continue;
                QStringList lines;
                for (const El &p : kids(C(s, "txBody"), "p")) {
                    QString l;
                    for (const El &r : kids(p)) if (r.localName() == QLatin1String("r") || r.localName() == QLatin1String("fld")) l += C(r, "t").text();
                    lines << l;
                }
                notes = lines.join('\n').trimmed();
            }
        }
        slide.insert("items", items);
        slide.insert("title", title);
        slide.insert("notes", notes);
        slide.insert("hidden", A(L.slide->root(), "show") == QLatin1String("0"));
        slides.append(slide);
        x.text += plain.trimmed() + QStringLiteral("\n\n");
    }
    return { { "ratio", x.cx / x.cy }, { "designWidth", kDesignW }, { "slides", slides }, { "text", x.text.trimmed() }, { "title", coreTitle(z) } };
}

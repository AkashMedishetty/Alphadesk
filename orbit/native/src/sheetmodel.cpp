#include "sheetmodel.h"
#include "files.h"

#include <QColor>
#include <QDate>
#include <QFile>
#include <QFileInfo>
#include <QLocale>
#include <QRegularExpression>
#include <QSaveFile>
#include <QTextStream>
#include <QXmlStreamReader>
#include <cmath>
#include <private/qzipreader_p.h>

#include "xlsxcell.h"
#include "xlsxcellformula.h"
#include "xlsxdocument.h"
#include "xlsxformat.h"
#include "xlsxworksheet.h"

namespace {

QString colName(int c) {
    QString s;
    while (c > 0) { c--; s.prepend(QChar('A' + c % 26)); c /= 26; }
    return s;
}
int colIndex(const QString &letters) {
    int c = 0;
    for (QChar ch : letters) c = c * 26 + (ch.toUpper().unicode() - 'A' + 1);
    return c;
}
bool keepInk(const QColor &c) { return c.isValid() && c.hsvSaturation() > 70 && c.value() > 60; }
bool keepFill(const QColor &c) { return c.isValid() && c.alpha() > 0 && !(c.red() > 245 && c.green() > 245 && c.blue() > 245); }

// ─── a small formula evaluator ───
struct Err { QString code; };

class Eval {
public:
    Eval(SheetModel *m, const QList<SheetModel::Sheet> *sheets, int sheet, const QString &f) : m(m), sheets(sheets), sheet(sheet), s(f) {}
    bool run(QVariant &out) {
        pos = 0;
        ok = true;
        out = expr();
        skip();
        if (pos < s.size()) ok = false;
        if (out.userType() == QMetaType::QVariantList) { const auto l = out.toList(); out = l.isEmpty() ? QVariant() : l.first(); }
        return ok;
    }

private:
    SheetModel *m;
    const QList<SheetModel::Sheet> *sheets;
    int sheet;
    QString s;
    int pos = 0;
    bool ok = true;

    void skip() { while (pos < s.size() && s[pos].isSpace()) pos++; }
    bool eat(const QString &t) {
        skip();
        if (s.mid(pos, t.size()).compare(t, Qt::CaseInsensitive) == 0) { pos += t.size(); return true; }
        return false;
    }
    static double num(const QVariant &v, bool *good = nullptr) {
        if (good) *good = true;
        if (!v.isValid()) return 0;
        if (v.userType() == QMetaType::Bool) return v.toBool() ? 1 : 0;
        if (v.userType() == QMetaType::QString) {
            bool k;
            const double d = v.toString().toDouble(&k);
            if (good) *good = k || v.toString().isEmpty();
            return k ? d : 0;
        }
        return v.toDouble();
    }
    static bool truthy(const QVariant &v) {
        if (v.userType() == QMetaType::QString) return v.toString().compare(QLatin1String("TRUE"), Qt::CaseInsensitive) == 0;
        return num(v) != 0;
    }
    static void flat(const QVariant &v, QVariantList &out) {
        if (v.userType() == QMetaType::QVariantList) for (const QVariant &x : v.toList()) flat(x, out);
        else out.append(v);
    }

    QVariant expr() {
        QVariant a = concat();
        for (;;) {
            skip();
            QString op;
            for (const char *o : { "<>", "<=", ">=", "=", "<", ">" }) if (eat(QLatin1String(o))) { op = QLatin1String(o); break; }
            if (op.isEmpty()) return a;
            const QVariant b = concat();
            int cmp;
            if (a.userType() == QMetaType::QString || b.userType() == QMetaType::QString) cmp = a.toString().compare(b.toString(), Qt::CaseInsensitive);
            else { const double x = num(a), y = num(b); cmp = x < y ? -1 : x > y ? 1 : 0; }
            bool r = op == "=" ? cmp == 0 : op == "<>" ? cmp != 0 : op == "<" ? cmp < 0 : op == ">" ? cmp > 0 : op == "<=" ? cmp <= 0 : cmp >= 0;
            a = r;
        }
    }
    QVariant concat() {
        QVariant a = add();
        while (eat(QStringLiteral("&"))) { const QVariant b = add(); a = a.toString() + b.toString(); }
        return a;
    }
    QVariant add() {
        QVariant a = mul();
        for (;;) {
            if (eat(QStringLiteral("+"))) a = num(a) + num(mul());
            else if (eat(QStringLiteral("-"))) a = num(a) - num(mul());
            else return a;
        }
    }
    QVariant mul() {
        QVariant a = pw();
        for (;;) {
            if (eat(QStringLiteral("*"))) a = num(a) * num(pw());
            else if (eat(QStringLiteral("/"))) { const double d = num(pw()); if (d == 0) { ok = false; return QVariant(); } a = num(a) / d; }
            else return a;
        }
    }
    QVariant pw() {
        QVariant a = unary();
        while (eat(QStringLiteral("^"))) a = std::pow(num(a), num(unary()));
        return a;
    }
    QVariant unary() {
        if (eat(QStringLiteral("-"))) return -num(unary());
        if (eat(QStringLiteral("+"))) return num(unary());
        QVariant v = primary();
        if (eat(QStringLiteral("%"))) v = num(v) / 100.0;
        return v;
    }
    int sheetByName(const QString &n) const {
        for (int i = 0; i < sheets->size(); i++) if (sheets->at(i).name.compare(n, Qt::CaseInsensitive) == 0) return i;
        return -1;
    }
    QVariant primary() {
        skip();
        if (pos >= s.size()) { ok = false; return {}; }
        const QChar ch = s[pos];
        if (ch == '(') { pos++; const QVariant v = expr(); if (!eat(QStringLiteral(")"))) ok = false; return v; }
        if (ch == '"') {
            QString t;
            pos++;
            while (pos < s.size()) {
                if (s[pos] == '"') { if (pos + 1 < s.size() && s[pos + 1] == '"') { t += '"'; pos += 2; continue; } pos++; break; }
                t += s[pos++];
            }
            return t;
        }
        if (ch.isDigit() || ch == '.') {
            static const QRegularExpression re(QStringLiteral("\\G\\d*\\.?\\d+(?:[eE][-+]?\\d+)?"));
            const auto mm = re.match(s, pos, QRegularExpression::NormalMatch, QRegularExpression::AnchorAtOffsetMatchOption);
            if (!mm.hasMatch()) { ok = false; return {}; }
            pos += mm.capturedLength();
            return mm.captured().toDouble();
        }
        // sheet-qualified reference: 'My sheet'!A1 or Sheet2!A1:B4
        int target = sheet;
        if (ch == '\'') {
            const int end = s.indexOf(QStringLiteral("'!"), pos + 1);
            if (end < 0) { ok = false; return {}; }
            target = sheetByName(s.mid(pos + 1, end - pos - 1));
            pos = end + 2;
            if (target < 0) { ok = false; return {}; }
            return ref(target);
        }
        static const QRegularExpression word(QStringLiteral("\\G[A-Za-z_][A-Za-z0-9_.]*"));
        const auto w = word.match(s, pos, QRegularExpression::NormalMatch, QRegularExpression::AnchorAtOffsetMatchOption);
        static const QRegularExpression cellRe(QStringLiteral("\\G\\$?[A-Za-z]{1,3}\\$?\\d+"));
        if (w.hasMatch()) {
            const QString name = w.captured();
            const int after = pos + w.capturedLength();
            if (after < s.size() && s[after] == '!') {
                target = sheetByName(name);
                if (target < 0) { ok = false; return {}; }
                pos = after + 1;
                return ref(target);
            }
            if (after < s.size() && s[after] == '(') { pos = after + 1; return call(name.toUpper()); }
            if (name.compare(QLatin1String("TRUE"), Qt::CaseInsensitive) == 0) { pos = after; return true; }
            if (name.compare(QLatin1String("FALSE"), Qt::CaseInsensitive) == 0) { pos = after; return false; }
        }
        if (cellRe.match(s, pos, QRegularExpression::NormalMatch, QRegularExpression::AnchorAtOffsetMatchOption).hasMatch()) return ref(target);
        ok = false;
        return {};
    }
    bool cell(int &r, int &c) {
        static const QRegularExpression re(QStringLiteral("\\G\\$?([A-Za-z]{1,3})\\$?(\\d+)"));
        const auto mm = re.match(s, pos, QRegularExpression::NormalMatch, QRegularExpression::AnchorAtOffsetMatchOption);
        if (!mm.hasMatch()) return false;
        pos += mm.capturedLength();
        c = colIndex(mm.captured(1));
        r = mm.captured(2).toInt();
        return true;
    }
    QVariant ref(int target) {
        int r1, c1;
        if (!cell(r1, c1)) { ok = false; return {}; }
        if (pos < s.size() && s[pos] == ':') {
            pos++;
            int r2, c2;
            if (!cell(r2, c2)) { ok = false; return {}; }
            QVariantList l;
            if (r2 < r1) std::swap(r1, r2);
            if (c2 < c1) std::swap(c1, c2);
            const auto &sh = sheets->at(target);
            r2 = qMin(r2, qMax(sh.rows, r1));
            c2 = qMin(c2, qMax(sh.cols, c1));
            for (int r = r1; r <= r2; r++) for (int c = c1; c <= c2; c++) l.append(m->valueAt(target, r, c));
            return l;
        }
        return m->valueAt(target, r1, c1);
    }
    QVariantList args() {
        QVariantList a;
        skip();
        if (eat(QStringLiteral(")"))) return a;
        for (;;) {
            a.append(expr());
            if (eat(QStringLiteral(","))) continue;
            if (eat(QStringLiteral(";"))) continue;
            if (!eat(QStringLiteral(")"))) ok = false;
            return a;
        }
    }
    QVariant call(const QString &fn) {
        // IF / IFERROR evaluate all arguments (no short circuit needed for these sizes)
        const QVariantList a = args();
        QVariantList all;
        for (const QVariant &v : a) flat(v, all);
        QList<double> nums;
        for (const QVariant &v : all) if (v.isValid() && v.userType() != QMetaType::QString && v.userType() != QMetaType::Bool) nums << v.toDouble();
        auto arg = [&](int i) { return i < a.size() ? a[i] : QVariant(); };
        if (fn == QLatin1String("SUM")) { double t = 0; for (double d : nums) t += d; return t; }
        if (fn == QLatin1String("PRODUCT")) { double t = 1; for (double d : nums) t *= d; return t; }
        if (fn == QLatin1String("AVERAGE")) { if (nums.isEmpty()) { ok = false; return {}; } double t = 0; for (double d : nums) t += d; return t / nums.size(); }
        if (fn == QLatin1String("MIN")) { if (nums.isEmpty()) return 0.0; return *std::min_element(nums.begin(), nums.end()); }
        if (fn == QLatin1String("MAX")) { if (nums.isEmpty()) return 0.0; return *std::max_element(nums.begin(), nums.end()); }
        if (fn == QLatin1String("COUNT")) return double(nums.size());
        if (fn == QLatin1String("COUNTA")) { int n = 0; for (const QVariant &v : all) if (v.isValid() && v.toString() != QString()) n++; return double(n); }
        if (fn == QLatin1String("ABS")) return std::fabs(num(arg(0)));
        if (fn == QLatin1String("INT")) return std::floor(num(arg(0)));
        if (fn == QLatin1String("SQRT")) return std::sqrt(num(arg(0)));
        if (fn == QLatin1String("MOD")) { const double d = num(arg(1)); if (d == 0) { ok = false; return {}; } const double x = num(arg(0)); return x - d * std::floor(x / d); }
        if (fn == QLatin1String("ROUND") || fn == QLatin1String("ROUNDUP") || fn == QLatin1String("ROUNDDOWN")) {
            const double p = std::pow(10.0, num(arg(1)));
            const double x = num(arg(0)) * p;
            const double r = fn == QLatin1String("ROUND") ? std::round(x) : fn == QLatin1String("ROUNDUP") ? (x < 0 ? std::floor(x) : std::ceil(x)) : std::trunc(x);
            return r / p;
        }
        if (fn == QLatin1String("IF")) return truthy(arg(0)) ? arg(1) : (a.size() > 2 ? arg(2) : QVariant(false));
        if (fn == QLatin1String("AND")) { for (const QVariant &v : all) if (!truthy(v)) return false; return true; }
        if (fn == QLatin1String("OR")) { for (const QVariant &v : all) if (truthy(v)) return true; return false; }
        if (fn == QLatin1String("NOT")) return !truthy(arg(0));
        if (fn == QLatin1String("CONCAT") || fn == QLatin1String("CONCATENATE")) { QString t; for (const QVariant &v : all) t += v.toString(); return t; }
        if (fn == QLatin1String("LEN")) return double(arg(0).toString().size());
        if (fn == QLatin1String("UPPER")) return arg(0).toString().toUpper();
        if (fn == QLatin1String("LOWER")) return arg(0).toString().toLower();
        if (fn == QLatin1String("TRIM")) return arg(0).toString().simplified();
        ok = false;   // not supported: keep the cached value
        return {};
    }
};

}  // namespace

SheetModel::SheetModel(QObject *parent) : QAbstractTableModel(parent) {}
SheetModel::~SheetModel() = default;

QStringList SheetModel::sheets() const {
    QStringList l;
    for (const Sheet &s : m_sheets) l << s.name;
    return l;
}

int SheetModel::frozenRows() const { return m_sheet < m_sheets.size() ? m_sheets[m_sheet].frozenRows : 0; }
int SheetModel::frozenCols() const { return m_sheet < m_sheets.size() ? m_sheets[m_sheet].frozenCols : 0; }
int SheetModel::dataRows() const { return m_sheet < m_sheets.size() ? m_sheets[m_sheet].rows + m_sheets[m_sheet].extraRows : 0; }
int SheetModel::dataCols() const { return m_sheet < m_sheets.size() ? m_sheets[m_sheet].cols : 0; }

int SheetModel::rowCount(const QModelIndex &p) const {
    if (p.isValid() || m_sheets.isEmpty()) return 0;
    return 1 + qMax(dataRows() + 12, 40);
}
int SheetModel::columnCount(const QModelIndex &p) const {
    if (p.isValid() || m_sheets.isEmpty()) return 0;
    return 1 + qMax(dataCols() + 2, 12);
}

void SheetModel::setSheet(int s) {
    if (s < 0 || s >= m_sheets.size() || s == m_sheet) return;
    beginResetModel();
    m_sheet = s;
    endResetModel();
    emit sheetChanged();
}

const SheetModel::Cell *SheetModel::cellAt(int r, int c) const {
    if (m_sheet >= m_sheets.size()) return nullptr;
    auto it = m_sheets[m_sheet].cells.constFind(key(r, c));
    return it == m_sheets[m_sheet].cells.constEnd() ? nullptr : &*it;
}

QVariant SheetModel::data(const QModelIndex &i, int role) const {
    if (!i.isValid()) return {};
    const int r = i.row(), c = i.column();
    if (r == 0 || c == 0) {
        switch (role) {
        case DisplayRole: return r == 0 && c == 0 ? QString() : r == 0 ? colName(c) : QString::number(r);
        case HeaderRole: return true;
        case AlignRole: return 2;
        default: return {};
        }
    }
    const Cell *cell = cellAt(r, c);
    switch (role) {
    case DisplayRole: return cell ? cell->display : QString();
    case HeaderRole: return false;
    case BoldRole: return cell && cell->bold;
    case ItalicRole: return cell && cell->italic;
    case UnderlineRole: return cell && cell->underline;
    case AlignRole: {
        if (!cell) return 1;
        if (cell->align) return cell->align;
        return cell->value.userType() == QMetaType::QString || !cell->value.isValid() ? 1 : (cell->value.userType() == QMetaType::Bool ? 2 : 3);
    }
    case InkRole: return cell ? cell->ink : QString();
    case FillRole: return cell ? cell->fill : QString();
    case FormulaRole: return cell && !cell->formula.isEmpty();
    case NumberRole: return cell && cell->value.isValid() && cell->value.userType() != QMetaType::QString;
    }
    return {};
}

QHash<int, QByteArray> SheetModel::roleNames() const {
    return { { DisplayRole, "display" }, { HeaderRole, "header" }, { BoldRole, "bold" }, { ItalicRole, "italic" }, { AlignRole, "align" },
             { InkRole, "ink" }, { FillRole, "fill" }, { FormulaRole, "formula" }, { NumberRole, "number" }, { UnderlineRole, "underline" } };
}

double SheetModel::columnWidth(int column) const {
    if (column == 0) return 46;
    if (m_sheet >= m_sheets.size()) return 100;
    const Sheet &s = m_sheets[m_sheet];
    const double ch = s.colW.value(column, s.defaultColW);
    if (ch <= 0) return 0;   // hidden column
    return qBound(40.0, ch * 7.4 + 12, 520.0);
}

double SheetModel::rowHeight(int row) const {
    if (row == 0) return 32;
    if (m_sheet >= m_sheets.size()) return 36;
    const Sheet &s = m_sheets[m_sheet];
    const double pt = s.rowH.value(row, s.defaultRowH);
    return qBound(36.0, pt * 1.6, 160.0);
}

QString SheetModel::cellName(int row, int column) const { return row > 0 && column > 0 ? colName(column) + QString::number(row) : QString(); }

QString SheetModel::editText(int row, int column) const {
    const Cell *c = cellAt(row, column);
    if (!c) return {};
    if (!c->formula.isEmpty()) return '=' + c->formula;
    if (c->value.userType() == QMetaType::Double && !c->date) return QString::number(c->value.toDouble(), 'g', 15);
    if (c->value.userType() == QMetaType::Bool) return c->value.toBool() ? QStringLiteral("TRUE") : QStringLiteral("FALSE");
    return c->display;
}

QString SheetModel::displayText(int row, int column) const { const Cell *c = cellAt(row, column); return c ? c->display : QString(); }

// ─── number formats (the common ones) ───
void SheetModel::format(Cell &c) const {
    const QVariant &v = c.value;
    if (c.error) { c.display = v.toString().isEmpty() ? QStringLiteral("#VALUE!") : v.toString(); return; }
    if (!v.isValid()) { c.display.clear(); return; }
    if (v.userType() == QMetaType::Bool) { c.display = v.toBool() ? QStringLiteral("TRUE") : QStringLiteral("FALSE"); return; }
    if (v.userType() == QMetaType::QDateTime || v.userType() == QMetaType::QDate) { c.display = QLocale::c().toString(v.toDate(), QStringLiteral("d MMM yyyy")); return; }
    if (v.userType() == QMetaType::QString) { c.display = v.toString(); return; }
    const double d = v.toDouble();
    QString code = c.numFmt;
    static const QHash<int, QString> builtin = { { 1, "0" }, { 2, "0.00" }, { 3, "#,##0" }, { 4, "#,##0.00" }, { 9, "0%" }, { 10, "0.00%" }, { 11, "0.00E+00" },
                                                 { 37, "#,##0" }, { 38, "#,##0" }, { 39, "#,##0.00" }, { 40, "#,##0.00" } };
    if (code.isEmpty()) code = builtin.value(c.numFmtId);
    const bool isDate = c.date || (c.numFmtId >= 14 && c.numFmtId <= 22) || (c.numFmtId >= 45 && c.numFmtId <= 47);
    if (isDate) {
        const QDateTime base(QDate(1899, 12, 30), QTime(0, 0));
        const QDateTime dt = base.addMSecs(qint64(std::llround(d * 86400000.0)));
        const bool hasTime = code.contains('h', Qt::CaseInsensitive) || (c.numFmtId >= 18 && c.numFmtId <= 22);
        const bool hasDate = !(c.numFmtId >= 18 && c.numFmtId <= 21) && (code.isEmpty() || code.contains('d', Qt::CaseInsensitive) || code.contains('y', Qt::CaseInsensitive));
        c.display = QLocale::c().toString(dt, hasDate && hasTime ? QStringLiteral("d MMM yyyy HH:mm") : hasTime ? QStringLiteral("HH:mm") : QStringLiteral("d MMM yyyy"));
        return;
    }
    if (code.isEmpty() || code.compare(QLatin1String("General"), Qt::CaseInsensitive) == 0) {
        if (std::fabs(d) >= 1e15 || (d != 0 && std::fabs(d) < 1e-9)) c.display = QString::number(d, 'g', 10);
        else { c.display = QString::number(d, 'f', 10); if (c.display.contains('.')) { while (c.display.endsWith('0')) c.display.chop(1); if (c.display.endsWith('.')) c.display.chop(1); } }
        // keep at most 10 significant digits
        if (c.display.size() > 12) c.display = QString::number(d, 'g', 10);
        return;
    }
    QString sec = code.section(';', d < 0 && code.contains(';') ? 1 : 0, d < 0 && code.contains(';') ? 1 : 0);
    const bool paren = d < 0 && sec.contains('(');
    static const QRegularExpression bracket(QStringLiteral("\\[\\$([^\\]-]*)[^\\]]*\\]"));
    QString symbol;
    auto bm = bracket.match(sec);
    if (bm.hasMatch()) symbol = bm.captured(1);
    sec.remove(QRegularExpression(QStringLiteral("\\[[^\\]]*\\]")));
    sec.remove(QRegularExpression(QStringLiteral("\"[^\"]*\"|_.|\\\\.|\\*.")));
    if (symbol.isEmpty()) for (const QString &sym : { QStringLiteral("$"), QStringLiteral("₹"), QStringLiteral("€"), QStringLiteral("£"), QStringLiteral("¥") }) if (sec.contains(sym)) { symbol = sym; break; }
    const bool pct = sec.contains('%');
    const bool sci = sec.contains(QLatin1String("E+"), Qt::CaseInsensitive);
    int decimals = 0;
    const int dot = sec.indexOf('.');
    if (dot >= 0) for (int i = dot + 1; i < sec.size() && (sec[i] == '0' || sec[i] == '#'); i++) decimals++;
    const bool group = sec.contains(QLatin1String(","));
    double x = pct ? d * 100 : d;
    if (d < 0 && code.contains(';')) x = std::fabs(x);
    QString out;
    if (sci) out = QString::number(x, 'E', decimals);
    else {
        QLocale loc = QLocale::c();
        loc.setNumberOptions(group ? QLocale::DefaultNumberOptions : QLocale::OmitGroupSeparator);
        out = loc.toString(x, 'f', decimals);
    }
    if (pct) out += '%';
    if (!symbol.isEmpty()) out = (out.startsWith('-') ? QStringLiteral("-") + symbol + out.mid(1) : symbol + out);
    if (paren) out = '(' + out + ')';
    else if (d < 0 && code.contains(';') && !out.startsWith('-')) out = '-' + out;
    c.display = out;
}

bool SheetModel::load(const QString &path) {
    beginResetModel();
    m_sheets.clear();
    m_doc.reset();
    m_edited.clear();
    m_sheet = 0;
    m_error.clear();
    m_path = path;
    const QString suf = QFileInfo(path).suffix().toLower();
    m_csv = suf == QLatin1String("csv") || suf == QLatin1String("tsv");
    bool ok = false;
    if (!Files().allowed(path) || !QFileInfo::exists(path)) m_error = QStringLiteral("This file is not available.");
    else if (m_csv) ok = loadCsv(path);
    else if (suf == QLatin1String("xlsx") || suf == QLatin1String("xlsm")) ok = loadXlsx(path);
    else m_error = suf == QLatin1String("xls") ? QStringLiteral("Old Excel files (.xls) are not supported. Save it as .xlsx.")
                                               : QStringLiteral("This spreadsheet type is not supported yet.");
    if (ok) recalc();
    endResetModel();
    m_dirty = false;
    emit loadedChanged();
    emit sheetChanged();
    emit dirtyChanged();
    return ok;
}

bool SheetModel::loadXlsx(const QString &path) {
    m_doc = std::make_unique<QXlsx::Document>(path);
    if (!m_doc->isLoadPackage()) { m_error = QStringLiteral("This spreadsheet could not be opened."); m_doc.reset(); return false; }
    for (const QString &name : m_doc->sheetNames()) {
        Sheet s;
        s.name = name;
        m_doc->selectSheet(name);
        QXlsx::Worksheet *ws = m_doc->currentWorksheet();
        if (ws && m_doc->currentSheet()->sheetType() == QXlsx::AbstractSheet::ST_WorkSheet) {
            int maxR = 0, maxC = 0;
            const auto cells = ws->getFullCells(&maxR, &maxC);
            for (const QXlsx::CellLocation &loc : cells) {
                if (!loc.cell) continue;
                Cell c;
                const QXlsx::Format f = loc.cell->format();
                c.value = loc.cell->value();
                // QXlsx reads cells without a t="…" attribute (numbers, the default) as text
                if (c.value.userType() == QMetaType::QString && (loc.cell->cellType() == QXlsx::Cell::CustomType || loc.cell->cellType() == QXlsx::Cell::NumberType || loc.cell->cellType() == QXlsx::Cell::DateType)) {
                    bool num = false;
                    const double d = c.value.toString().toDouble(&num);
                    if (num) c.value = d;
                }
                if (loc.cell->hasFormula()) c.formula = loc.cell->formula().formulaText();
                c.error = loc.cell->cellType() == QXlsx::Cell::ErrorType;
                c.numFmt = f.numberFormat();
                c.numFmtId = f.numberFormatIndex();
                c.date = loc.cell->isDateTime();
                c.bold = f.fontBold();
                c.italic = f.fontItalic();
                c.underline = f.fontUnderline() != QXlsx::Format::FontUnderlineNone;
                if (keepInk(f.fontColor())) c.ink = f.fontColor().name();
                if (keepFill(f.patternBackgroundColor())) c.fill = f.patternBackgroundColor().name();
                switch (f.horizontalAlignment()) {
                case QXlsx::Format::AlignLeft: c.align = 1; break;
                case QXlsx::Format::AlignHCenter: case QXlsx::Format::AlignHMerge: c.align = 2; break;
                case QXlsx::Format::AlignRight: c.align = 3; break;
                default: break;
                }
                if (!c.value.isValid() && c.formula.isEmpty() && c.fill.isEmpty()) continue;
                s.rows = qMax(s.rows, loc.row);
                s.cols = qMax(s.cols, loc.col);
                s.cells.insert(key(loc.row, loc.col), c);
            }
            for (int col = 1; col <= qMax(s.cols + 2, 12); col++) {
                const double w = ws->columnWidth(col);
                if (ws->isColumnHidden(col)) s.colW.insert(col, 0);
                else if (w > 0) s.colW.insert(col, w);
            }
            for (int row = 1; row <= s.rows; row++) {
                const double h = ws->rowHeight(row);
                if (h > 0) s.rowH.insert(row, h);
            }
        }
        m_sheets.append(s);
    }
    m_doc->selectSheet(0);
    readPanes(path);
    if (m_sheets.isEmpty()) { m_error = QStringLiteral("This spreadsheet has no sheets."); return false; }
    return true;
}

// Frozen panes: <sheetView><pane xSplit ySplit state="frozen"/> (QXlsx does not read them).
void SheetModel::readPanes(const QString &path) {
    QZipReader z(path);
    if (!z.isReadable()) return;
    QXmlStreamReader wb(z.fileData(QStringLiteral("xl/workbook.xml")));
    QStringList rids;
    while (!wb.atEnd()) if (wb.readNext() == QXmlStreamReader::StartElement && wb.name() == QLatin1String("sheet")) {
        for (const auto &a : wb.attributes()) if (a.name() == QLatin1String("id")) rids << a.value().toString();
    }
    QHash<QString, QString> targets;
    QXmlStreamReader rels(z.fileData(QStringLiteral("xl/_rels/workbook.xml.rels")));
    while (!rels.atEnd()) if (rels.readNext() == QXmlStreamReader::StartElement && rels.name() == QLatin1String("Relationship")) {
        QString t = rels.attributes().value(QLatin1String("Target")).toString();
        t = t.startsWith('/') ? t.mid(1) : QStringLiteral("xl/") + t;
        targets.insert(rels.attributes().value(QLatin1String("Id")).toString(), t);
    }
    for (int i = 0; i < rids.size() && i < m_sheets.size(); i++) {
        QXmlStreamReader x(z.fileData(targets.value(rids[i])));
        while (!x.atEnd()) {
            if (x.readNext() != QXmlStreamReader::StartElement) continue;
            if (x.name() == QLatin1String("sheetData")) break;
            if (x.name() == QLatin1String("pane") && x.attributes().value(QLatin1String("state")).startsWith(QLatin1String("frozen"))) {
                m_sheets[i].frozenCols = qBound(0, int(x.attributes().value(QLatin1String("xSplit")).toDouble()), 6);
                m_sheets[i].frozenRows = qBound(0, int(x.attributes().value(QLatin1String("ySplit")).toDouble()), 10);
            }
        }
    }
}

bool SheetModel::loadCsv(const QString &path) {
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) { m_error = QStringLiteral("This file could not be read."); return false; }
    const QString text = QString::fromUtf8(f.read(16 * 1024 * 1024));
    const QString first = text.section('\n', 0, 0);
    m_sep = QFileInfo(path).suffix().toLower() == QLatin1String("tsv") || first.count('\t') > first.count(',') ? '\t' : first.count(';') > first.count(',') ? ';' : ',';
    Sheet s;
    s.name = QFileInfo(path).completeBaseName();
    int r = 1, c = 1;
    QString field;
    bool quoted = false, wasQuoted = false;
    auto put = [&]() {
        if (!field.isEmpty() || wasQuoted) {
            Cell cell;
            bool num = false;
            const double d = wasQuoted ? 0 : field.trimmed().toDouble(&num);
            cell.value = num ? QVariant(d) : QVariant(field);
            format(cell);
            s.cells.insert(key(r, c), cell);
            s.rows = qMax(s.rows, r);
            s.cols = qMax(s.cols, c);
        }
        field.clear();
        wasQuoted = false;
    };
    for (int i = 0; i < text.size(); i++) {
        const QChar ch = text[i];
        if (quoted) {
            if (ch == '"') { if (i + 1 < text.size() && text[i + 1] == '"') { field += '"'; i++; } else quoted = false; }
            else field += ch;
        } else if (ch == '"' && field.isEmpty()) { quoted = true; wasQuoted = true; }
        else if (ch == m_sep) { put(); c++; }
        else if (ch == '\n') { put(); r++; c = 1; }
        else if (ch != '\r') field += ch;
    }
    put();
    // size columns to their content (CSV has no widths)
    for (int col = 1; col <= s.cols; col++) {
        int w = 6;
        for (int row = 1; row <= qMin(s.rows, 200); row++) { auto it = s.cells.constFind(key(row, col)); if (it != s.cells.constEnd()) w = qMax(w, int(it->display.size())); }
        s.colW.insert(col, qMin(w + 2, 48));
    }
    m_sheets.append(s);
    return true;
}

QVariant SheetModel::valueAt(int sheet, int r, int c) {
    if (sheet < 0 || sheet >= m_sheets.size()) return {};
    auto &cells = m_sheets[sheet].cells;
    auto it = cells.find(key(r, c));
    if (it == cells.end()) return {};
    if (!it->formula.isEmpty()) {
        const quint64 k = quint64(sheet) << 40 | key(r, c);
        if (m_evalPass.value(k) != m_pass) {
            m_evalPass.insert(k, m_pass);   // marks it in progress too: cycles read the old value
            QVariant v;
            Eval e(this, &m_sheets, sheet, it->formula);
            if (e.run(v) && v.isValid()) {
                auto it2 = m_sheets[sheet].cells.find(key(r, c));
                it2->value = v;
                it2->error = false;
                format(*it2);
                return v;
            }
            it = cells.find(key(r, c));
        }
    }
    return it->value;
}

void SheetModel::recalc() {
    m_pass++;
    for (int s = 0; s < m_sheets.size(); s++) {
        const QList<quint64> keys = m_sheets[s].cells.keys();
        for (quint64 k : keys) {
            Cell &c = m_sheets[s].cells[k];
            if (c.formula.isEmpty()) { format(c); continue; }
            valueAt(s, int(k >> 16), int(k & 0xFFFF));
            format(m_sheets[s].cells[k]);
        }
    }
}

void SheetModel::setCell(int row, int column, const QString &text) {
    if (row < 1 || column < 1 || m_sheet >= m_sheets.size()) return;
    Sheet &s = m_sheets[m_sheet];
    Cell &c = s.cells[key(row, column)];
    const QString t = text.trimmed();
    c.formula.clear();
    c.error = false;
    if (t.startsWith('=') && t.size() > 1) { c.formula = t.mid(1); c.value = QVariant(); }
    else if (t.isEmpty()) c.value = QVariant();
    else if (t.compare(QLatin1String("TRUE"), Qt::CaseInsensitive) == 0 || t.compare(QLatin1String("FALSE"), Qt::CaseInsensitive) == 0) c.value = t.toUpper() == QLatin1String("TRUE");
    else {
        QString n = t;
        const bool pct = n.endsWith('%');
        if (pct) n.chop(1);
        n.remove(',');
        bool num = false;
        const double d = n.toDouble(&num);
        c.value = num ? QVariant(pct ? d / 100 : d) : QVariant(text);
        if (num && pct && c.numFmt.isEmpty() && c.numFmtId == 0) c.numFmtId = 9;
    }
    if (c.date && c.value.userType() == QMetaType::QString) c.date = false;
    const int before = s.rows + s.extraRows;
    s.rows = qMax(s.rows, row);
    s.cols = qMax(s.cols, column);
    s.extraRows = qMax(0, before - s.rows);
    m_edited.insert(quint64(m_sheet) << 40 | key(row, column), true);
    const int oldRows = rowCount(), oldCols = columnCount();
    recalc();
    if (rowCount() != oldRows || columnCount() != oldCols) { beginResetModel(); endResetModel(); }
    else emit dataChanged(index(1, 1), index(rowCount() - 1, columnCount() - 1));
    if (!m_dirty) { m_dirty = true; emit dirtyChanged(); }
    emit sheetChanged();
}

int SheetModel::addRow() {
    if (m_sheet >= m_sheets.size()) return 0;
    beginResetModel();
    m_sheets[m_sheet].extraRows++;
    endResetModel();
    emit sheetChanged();
    return dataRows();
}

QString SheetModel::save() {
    if (m_sheets.isEmpty()) return QStringLiteral("Nothing to save");
    if (!Files().allowed(m_path)) return QStringLiteral("Not allowed here");
    if (m_csv) {
        const Sheet &s = m_sheets.first();
        QString out;
        for (int r = 1; r <= s.rows; r++) {
            QStringList row;
            for (int c = 1; c <= s.cols; c++) {
                auto it = s.cells.constFind(key(r, c));
                QString v;
                if (it != s.cells.constEnd()) v = it->value.userType() == QMetaType::Double ? QString::number(it->value.toDouble(), 'g', 15) : it->value.toString();
                if (v.contains(m_sep) || v.contains('"') || v.contains('\n')) v = '"' + QString(v).replace(QStringLiteral("\""), QStringLiteral("\"\"")) + '"';
                row << v;
            }
            out += row.join(m_sep) + QStringLiteral("\r\n");
        }
        QSaveFile f(m_path);
        if (!f.open(QIODevice::WriteOnly)) return QStringLiteral("Could not save");
        f.write(out.toUtf8());
        if (!f.commit()) return QStringLiteral("Could not save");
    } else {
        if (!m_doc) return QStringLiteral("Could not save");
        for (int si = 0; si < m_sheets.size(); si++) {
            m_doc->selectSheet(si);
            QXlsx::Worksheet *ws = m_doc->currentWorksheet();
            if (!ws) continue;
            for (auto it = m_sheets[si].cells.cbegin(); it != m_sheets[si].cells.cend(); ++it) {
                const int r = int(it.key() >> 16), c = int(it.key() & 0xFFFF);
                const bool edited = m_edited.contains(quint64(si) << 40 | it.key());
                if (!it->formula.isEmpty()) {
                    // formulas: write the formula with its recalculated result (Excel recalculates too)
                    auto old = ws->cellAt(r, c);
                    if (!edited && old && old->value() == it->value) continue;
                    ws->writeFormula(r, c, QXlsx::CellFormula(it->formula), QXlsx::Format(), it->value.toDouble());
                } else if (edited) {
                    if (!it->value.isValid()) ws->writeBlank(r, c);
                    else ws->write(r, c, it->value);
                }
            }
        }
        m_doc->selectSheet(m_sheet);
        const QString tmp = m_path + QStringLiteral(".saving.xlsx");
        if (!m_doc->saveAs(tmp)) { QFile::remove(tmp); return QStringLiteral("Could not save"); }
        QFile::remove(m_path);
        if (!QFile::rename(tmp, m_path)) return QStringLiteral("Could not save");
    }
    m_edited.clear();
    m_dirty = false;
    emit dirtyChanged();
    return {};
}

QString SheetModel::text() const {
    if (m_sheet >= m_sheets.size()) return {};
    const Sheet &s = m_sheets[m_sheet];
    QStringList lines;
    for (int r = 1; r <= s.rows; r++) {
        QStringList row;
        for (int c = 1; c <= s.cols; c++) { auto it = s.cells.constFind(key(r, c)); row << (it == s.cells.constEnd() ? QString() : it->display); }
        lines << row.join('\t');
    }
    return lines.join('\n');
}

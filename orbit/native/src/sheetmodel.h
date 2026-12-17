#pragma once
// SheetModel: a spreadsheet (.xlsx through QXlsx, .csv through a small parser) as a table model
// for QML TableViews. Row 0 holds the column letters and column 0 the row numbers, so the
// frozen header strips are just TableViews of the same model kept in sync with the body.
// Values show as Excel stored them (cached formula results); a small evaluator fills formulas
// without a cached value and recalculates after an edit (SUM, AVERAGE, MIN, MAX, COUNT, IF, …).
#include <QAbstractTableModel>
#include <QHash>
#include <QStringList>
#include <QVariant>
#include <QtQml/qqmlregistration.h>
#include <memory>

namespace QXlsx { class Document; }

class SheetModel : public QAbstractTableModel {
    Q_OBJECT
    QML_ELEMENT
    Q_PROPERTY(QString path READ path NOTIFY loadedChanged)
    Q_PROPERTY(QString error READ error NOTIFY loadedChanged)
    Q_PROPERTY(QStringList sheets READ sheets NOTIFY loadedChanged)
    Q_PROPERTY(bool csv READ csv NOTIFY loadedChanged)
    Q_PROPERTY(int sheet READ sheet WRITE setSheet NOTIFY sheetChanged)
    /** Frozen panes stored in the file (rows / columns that stay put), excluding the headers. */
    Q_PROPERTY(int frozenRows READ frozenRows NOTIFY sheetChanged)
    Q_PROPERTY(int frozenCols READ frozenCols NOTIFY sheetChanged)
    /** Data extent of the current sheet (1-based last row / column with content). */
    Q_PROPERTY(int dataRows READ dataRows NOTIFY sheetChanged)
    Q_PROPERTY(int dataCols READ dataCols NOTIFY sheetChanged)
    Q_PROPERTY(bool dirty READ dirty NOTIFY dirtyChanged)

public:
    enum Roles { DisplayRole = Qt::DisplayRole, HeaderRole = Qt::UserRole + 1, BoldRole, ItalicRole, AlignRole, InkRole, FillRole, FormulaRole, NumberRole, UnderlineRole };
    explicit SheetModel(QObject *parent = nullptr);
    ~SheetModel() override;

    int rowCount(const QModelIndex &parent = QModelIndex()) const override;
    int columnCount(const QModelIndex &parent = QModelIndex()) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

    QString path() const { return m_path; }
    QString error() const { return m_error; }
    QStringList sheets() const;
    bool csv() const { return m_csv; }
    int sheet() const { return m_sheet; }
    void setSheet(int s);
    int frozenRows() const;
    int frozenCols() const;
    int dataRows() const;
    int dataCols() const;
    bool dirty() const { return m_dirty; }

    Q_INVOKABLE bool load(const QString &path);
    /** Width / height in px of a model column / row (0 = the header strip). */
    Q_INVOKABLE double columnWidth(int column) const;
    Q_INVOKABLE double rowHeight(int row) const;
    /** "B3" for model (row 3, column 2). */
    Q_INVOKABLE QString cellName(int row, int column) const;
    /** What the edit field shows: the formula ("=SUM(B2:B5)") or the raw value. */
    Q_INVOKABLE QString editText(int row, int column) const;
    Q_INVOKABLE QString displayText(int row, int column) const;
    Q_INVOKABLE void setCell(int row, int column, const QString &text);
    /** Adds an empty row under the data; returns its model row. */
    Q_INVOKABLE int addRow();
    /** Writes the file back (xlsx: through QXlsx, keeping styles; csv: plain text). "" = saved. */
    Q_INVOKABLE QString save();
    /** The current sheet as tab-separated text (for copy / send). */
    Q_INVOKABLE QString text() const;

    struct Cell {
        QVariant value;        // double, QString, bool; invalid = empty
        QString formula;       // without "="
        QString display;
        QString numFmt;
        int numFmtId = 0;
        bool date = false;
        bool bold = false, italic = false, underline = false;
        QString ink, fill;     // colours worth keeping, "" otherwise
        int align = 0;         // 0 general, 1 left, 2 center, 3 right
        bool error = false;
    };
    struct Sheet {
        QString name;
        QHash<quint64, Cell> cells;
        QHash<int, double> colW;     // 1-based column → width in characters
        QHash<int, double> rowH;     // 1-based row → height in points
        double defaultColW = 8.43;
        double defaultRowH = 15;
        int rows = 0, cols = 0;
        int extraRows = 0;           // rows added by "Add row"
        int frozenRows = 0, frozenCols = 0;
    };
    static quint64 key(int r, int c) { return quint64(r) << 16 | quint64(c); }
    QVariant valueAt(int sheet, int r, int c);   // evaluates formulas on demand (evaluator)

signals:
    void loadedChanged();
    void sheetChanged();
    void dirtyChanged();

private:
    bool loadXlsx(const QString &path);
    bool loadCsv(const QString &path);
    void recalc();
    void format(Cell &c) const;
    const Cell *cellAt(int r, int c) const;
    void readPanes(const QString &path);

    QString m_path, m_error;
    bool m_csv = false;
    QChar m_sep = ',';
    int m_sheet = 0;
    bool m_dirty = false;
    QList<Sheet> m_sheets;
    std::unique_ptr<QXlsx::Document> m_doc;
    QHash<quint64, int> m_evalPass;  // (sheet, r, c) → pass when evaluated
    int m_pass = 0;
    QHash<quint64, bool> m_edited;   // (sheet<<40 | key) cells to write back
};

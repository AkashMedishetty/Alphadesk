# QXlsx (MIT, https://github.com/QtExcel/QXlsx), vendored unchanged under header/ and source/.
# Built as a static library with the app. It needs Qt GUI's *private* headers (QZipReader /
# QZipWriter): Debian/Ubuntu qt6-base-private-dev, Alpine qt6-qtbase-private-dev.
# CMakeLists.upstream.txt is upstream's own build file, kept for reference when updating.
file(GLOB QXLSX_SOURCES ${CMAKE_CURRENT_LIST_DIR}/source/*.cpp)
file(GLOB QXLSX_HEADERS ${CMAKE_CURRENT_LIST_DIR}/header/*.h)
add_library(QXlsx STATIC ${QXLSX_SOURCES} ${QXLSX_HEADERS})
set_target_properties(QXlsx PROPERTIES AUTOMOC ON POSITION_INDEPENDENT_CODE ON)
target_include_directories(QXlsx PUBLIC ${CMAKE_CURRENT_LIST_DIR}/header)
target_compile_definitions(QXlsx PRIVATE QT_NO_KEYWORDS QT_NO_CAST_TO_ASCII QT_NO_CAST_FROM_ASCII
    QT_NO_URL_CAST_FROM_STRING QT_NO_CAST_FROM_BYTEARRAY QT_USE_QSTRINGBUILDER QT_USE_FAST_OPERATOR_PLUS)
target_link_libraries(QXlsx PUBLIC Qt6::Core Qt6::Gui Qt6::GuiPrivate)

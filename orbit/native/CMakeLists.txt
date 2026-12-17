# Orbit native — the Orbit OS tablet app (Qt Quick). Same hub protocol as the web client
# (shared/protocol.ts); the logic in qml/js mirrors client/src/lib (sync, derive, labels, time).
cmake_minimum_required(VERSION 3.21)
project(orbit-native VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Qt6 6.4 REQUIRED COMPONENTS Core Gui Qml Quick)
if(COMMAND qt_policy)
  qt_policy(SET QTP0001 OLD)
endif()
qt_standard_project_setup()

qt_add_executable(orbit src/main.cpp src/native.cpp src/native.h src/files.cpp src/files.h src/shell.cpp src/shell.h
    src/docs.cpp src/docs.h src/ooxml.cpp src/ooxml.h src/sheetmodel.cpp src/sheetmodel.h)

file(GLOB_RECURSE ORBIT_QML RELATIVE ${CMAKE_CURRENT_SOURCE_DIR} CONFIGURE_DEPENDS qml/*.qml qml/*.js)
set_source_files_properties(qml/Theme.qml qml/Store.qml qml/Sys.qml qml/Media.qml PROPERTIES QT_QML_SINGLETON_TYPE TRUE)

qt_add_qml_module(orbit
    URI Orbit
    VERSION 1.0
    RESOURCE_PREFIX /
    QML_FILES ${ORBIT_QML}
    SOURCES src/native.h src/native.cpp src/files.h src/files.cpp src/shell.h src/shell.cpp
            src/docs.h src/docs.cpp src/ooxml.h src/ooxml.cpp src/sheetmodel.h src/sheetmodel.cpp
)

# Documents app (docs/OFFICE.md): QXlsx for .xlsx (vendored, needs Qt GUI private headers for its
# zip reader/writer, which the .docx/.pptx readers use too) and Poppler for PDF (optional).
find_package(Qt6 REQUIRED COMPONENTS Xml)
if(NOT TARGET Qt6::GuiPrivate)   # Qt ≥ 6.9 ships the private targets as their own packages
    find_package(Qt6 REQUIRED COMPONENTS GuiPrivate)
endif()
include(third_party/QXlsx/qxlsx.cmake)
target_link_libraries(orbit PRIVATE QXlsx Qt6::GuiPrivate Qt6::Xml)
find_package(PkgConfig QUIET)
if(PkgConfig_FOUND)
    pkg_check_modules(POPPLER_QT6 IMPORTED_TARGET poppler-qt6)
endif()
if(POPPLER_QT6_FOUND)
    target_link_libraries(orbit PRIVATE PkgConfig::POPPLER_QT6)
    target_compile_definitions(orbit PRIVATE ORBIT_HAS_POPPLER=1)
else()
    message(WARNING "poppler-qt6 not found: the Documents app opens PDFs only once it is installed")
endif()

# Brand fonts (DM Sans: the kit's stand-in for Satoshi; DM Mono for production labels)
qt_add_resources(orbit "brand"
    PREFIX "/Orbit"
    FILES brand/fonts/DMSans.ttf brand/fonts/DMMono-Regular.ttf brand/fonts/DMMono-Medium.ttf
          brand/svg/phe-mark-twotone.svg brand/svg/phe-mark-twotone-reversed.svg brand/svg/phe-mark-primary.svg
          brand/svg/phe-mark-reversed.svg brand/svg/phe-app-icon-rounded.svg brand/svg/phe-lockup-horizontal.svg
          brand/svg/phe-lockup-horizontal-reversed.svg brand/svg/phe-lockup-stacked.svg brand/svg/phe-lockup-stacked-reversed.svg)

# The goo shader (merging dots and capsules); without Qt Shader Tools the app falls back to plain shapes
find_package(Qt6 QUIET COMPONENTS ShaderTools)
if(Qt6ShaderTools_FOUND)
    qt_add_shaders(orbit "shaders" PREFIX "/Orbit" FILES shaders/goo.frag)
    target_compile_definitions(orbit PRIVATE ORBIT_HAS_SHADERS=1)
endif()

target_include_directories(orbit PRIVATE src)
target_compile_definitions(orbit PRIVATE ORBIT_VERSION="${PROJECT_VERSION}")
target_link_libraries(orbit PRIVATE Qt6::Core Qt6::Gui Qt6::Qml Qt6::Quick)
install(TARGETS orbit RUNTIME DESTINATION bin)

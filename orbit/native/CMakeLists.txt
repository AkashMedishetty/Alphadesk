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

qt_add_executable(orbit src/main.cpp src/native.cpp src/native.h src/files.cpp src/files.h src/shell.cpp src/shell.h)

file(GLOB_RECURSE ORBIT_QML RELATIVE ${CMAKE_CURRENT_SOURCE_DIR} CONFIGURE_DEPENDS qml/*.qml qml/*.js)
set_source_files_properties(qml/Theme.qml qml/Store.qml qml/Sys.qml PROPERTIES QT_QML_SINGLETON_TYPE TRUE)

qt_add_qml_module(orbit
    URI Orbit
    VERSION 1.0
    RESOURCE_PREFIX /
    QML_FILES ${ORBIT_QML}
    SOURCES src/native.h src/native.cpp src/files.h src/files.cpp src/shell.h src/shell.cpp
)

target_include_directories(orbit PRIVATE src)
target_compile_definitions(orbit PRIVATE ORBIT_VERSION="${PROJECT_VERSION}")
target_link_libraries(orbit PRIVATE Qt6::Core Qt6::Gui Qt6::Qml Qt6::Quick)
install(TARGETS orbit RUNTIME DESTINATION bin)

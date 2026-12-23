cmake_minimum_required(VERSION 3.25)
project(caramel LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# MLX, built from source as a static library with its Metal kernels (mlx.metallib, shipped beside the module)
set(CARAMEL_MLX_TAG "v0.32.5" CACHE STRING "MLX release")
set(MLX_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(MLX_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(MLX_BUILD_BENCHMARKS OFF CACHE BOOL "" FORCE)
set(MLX_BUILD_PYTHON_BINDINGS OFF CACHE BOOL "" FORCE)
set(MLX_BUILD_METAL ON CACHE BOOL "" FORCE)
set(MLX_BUILD_GGUF OFF CACHE BOOL "" FORCE)
set(MLX_BUILD_SAFETENSORS ON CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)

include(FetchContent)
FetchContent_Declare(mlx GIT_REPOSITORY https://github.com/ml-explore/mlx.git GIT_TAG ${CARAMEL_MLX_TAG} GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(mlx)

if(NOT NODE_API_HEADERS)
  message(FATAL_ERROR "Set NODE_API_HEADERS to a folder with node_api.h")
endif()

add_library(caramel MODULE src/addon.cpp src/engine.cpp)
target_include_directories(caramel PRIVATE ${NODE_API_HEADERS})
target_compile_definitions(caramel PRIVATE NAPI_VERSION=8 NODE_GYP_MODULE_NAME=caramel)
target_link_libraries(caramel PRIVATE mlx)
# the Node-API calls are the host's own, found when it loads the module
target_link_options(caramel PRIVATE -undefined dynamic_lookup)
set_target_properties(caramel PROPERTIES PREFIX "" SUFFIX ".node")

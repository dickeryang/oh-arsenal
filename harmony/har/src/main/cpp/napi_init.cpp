#include "napi/native_api.h"

/**
 * NAPI 桥接入口（工具链验证 + 后续加速函数接入点）。
 * 当前仅暴露 probe() 用于验证 arm64-v8a .so 的交叉编译与加载链路。
 */
static napi_value Probe(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result = nullptr;
  napi_create_int32(env, 1, &result);
  return result;
}

EXTERN_C_START
static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor desc[] = {
      {"probe", nullptr, Probe, nullptr, nullptr, nullptr, napi_default, nullptr}};
  napi_define_properties(env, exports, sizeof(desc) / sizeof(desc[0]), desc);
  return exports;
}
EXTERN_C_END

static napi_module ohArsenalModule = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "oharsenal_napi",
    .nm_priv = ((void *)0),
    .reserved = {0},
};

extern "C" __attribute__((constructor)) void RegisterOhArsenalModule(void) {
  napi_module_register(&ohArsenalModule);
}

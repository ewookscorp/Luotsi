// appubot-glass: macOS 26's Liquid Glass (NSGlassEffectView) behind the main window's frame. A Node-API module
// loaded into Electron's main process (electron/windowGlass.ts), so it can add a view to the window's own view tree,
// which the helper, a process of its own, can't. Only the few Node-API calls below are used; they are looked up in
// Electron when the module loads (-undefined dynamic_lookup), so no Node headers are needed to build it.
//
// NSGlassEffectView is found by name at run time: on macOS before 26 there is none, `available()` is false and the
// window keeps its vibrancy. Every call runs on the main thread (Electron's main process is AppKit's main thread).
//
//   available(): boolean
//   place(handle: Buffer, radius): boolean
//     the glass under the window's whole page, flush with its edges, its corners this round (points); it grows and
//     shrinks with the window
//   remove(handle: Buffer): void

#import <AppKit/AppKit.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env env, napi_callback_info info);

extern napi_status napi_get_cb_info(napi_env env, napi_callback_info info, size_t *argc, napi_value *argv, napi_value *this_arg, void **data);
extern napi_status napi_get_buffer_info(napi_env env, napi_value value, void **data, size_t *length);
extern napi_status napi_get_value_double(napi_env env, napi_value value, double *result);
extern napi_status napi_get_boolean(napi_env env, bool value, napi_value *result);
extern napi_status napi_get_undefined(napi_env env, napi_value *result);
extern napi_status napi_create_function(napi_env env, const char *name, size_t length, napi_callback cb, void *data, napi_value *result);
extern napi_status napi_set_named_property(napi_env env, napi_value object, const char *name, napi_value value);

static NSString *const kGlassId = @"appubot-sidebar-glass";

static napi_value boolean(napi_env env, bool v) { napi_value r = NULL; napi_get_boolean(env, v, &r); return r; }
static napi_value undefined(napi_env env) { napi_value r = NULL; napi_get_undefined(env, &r); return r; }

/** the window's content view, from BrowserWindow.getNativeWindowHandle() (a Buffer holding an NSView pointer) */
static NSView *contentOf(napi_env env, napi_value handle) {
  void *data = NULL; size_t length = 0;
  if (napi_get_buffer_info(env, handle, &data, &length) != 0 || length < sizeof(void *)) return nil;
  NSView *view = (__bridge NSView *)(*(void **)data);
  NSWindow *window = view.window;
  return window ? window.contentView : view;
}

static NSView *glassIn(NSView *content) {
  for (NSView *v in content.subviews) if ([v.identifier isEqualToString:kGlassId]) return v;
  return nil;
}

static double number(napi_env env, napi_value v) { double d = 0; napi_get_value_double(env, v, &d); return d; }

static napi_value available(napi_env env, napi_callback_info info) {
  return boolean(env, NSClassFromString(@"NSGlassEffectView") != nil);
}

static napi_value place(napi_env env, napi_callback_info info) {
  size_t argc = 2; napi_value argv[2] = {0};
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  Class cls = NSClassFromString(@"NSGlassEffectView");
  if (argc < 2 || !cls) return boolean(env, false);
  NSView *content = contentOf(env, argv[0]);
  if (!content) return boolean(env, false);
  double radius = number(env, argv[1]);
  NSView *glass = glassIn(content);
  if (!glass) {
    glass = [[cls alloc] initWithFrame:NSZeroRect];
    glass.identifier = kGlassId;
    // under the page, over the window's vibrancy (Electron puts that at the bottom of the same view)
    NSView *below = nil;
    for (NSView *v in content.subviews) if ([v isKindOfClass:[NSVisualEffectView class]]) { below = v; break; }
    if (below) [content addSubview:glass positioned:NSWindowAbove relativeTo:below];
    else [content addSubview:glass positioned:NSWindowBelow relativeTo:nil];
  }
  glass.frame = content.bounds;
  glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [glass setValue:@(radius) forKey:@"cornerRadius"];
  return boolean(env, true);
}

static napi_value removeGlass(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1] = {0};
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc < 1) return undefined(env);
  NSView *content = contentOf(env, argv[0]);
  [glassIn(content) removeFromSuperview];
  return undefined(env);
}

static void define(napi_env env, napi_value exports, const char *name, napi_callback cb) {
  napi_value fn = NULL;
  if (napi_create_function(env, name, SIZE_MAX, cb, NULL, &fn) == 0) napi_set_named_property(env, exports, name, fn);
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  define(env, exports, "available", available);
  define(env, exports, "place", place);
  define(env, exports, "remove", removeGlass);
  return exports;
}

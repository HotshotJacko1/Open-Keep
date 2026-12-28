/* Copyright (c) 2026. Licensed under AGPLv3.
 *
 * Stops the build if LibTomCrypt would have no system random source, once its
 * own headers have had their say over ltc_config.h. It would still compile and
 * pass every test on a fast computer, then hang on a slower one (ltc_config.h).
 */
#include "tomcrypt.h"

#if !defined(_WIN32) && (!defined(LTC_DEVRANDOM) || defined(LTC_NO_FILE))
#error "LibTomCrypt can't read /dev/urandom: check LTC_DEVRANDOM and LTC_NO_FILE in ltc_config.h"
#endif

/* An empty source file isn't valid C. */
typedef int open_keep_rng_check;

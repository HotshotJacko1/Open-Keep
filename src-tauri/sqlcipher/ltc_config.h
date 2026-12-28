/* Copyright (c) 2026. Licensed under AGPLv3.
 *
 * The one LibTomCrypt configuration for the desktop SQLCipher build (build.rs).
 * Every SQLCipher and LibTomCrypt translation unit is compiled with this header
 * forced in, so struct layouts agree between them. Same switch set as the one
 * sqlcipher-src is tested with, minus the WebAssembly-only clock override, and
 * with the system's random source on every OS (below).
 */
#ifndef OPEN_KEEP_LTC_CONFIG_H
#define OPEN_KEEP_LTC_CONFIG_H

#define LTC_NOTHING
#define LTC_RIJNDAEL
#define LTC_CBC_MODE
#define LTC_SHA1
#define LTC_SHA256
#define LTC_SHA512
#define LTC_HASH_HELPERS
#define LTC_HMAC
#define LTC_FORTUNA
#define LTC_PKCS_5
#define LTC_RNG_GET_BYTES
#define LTC_PRNG_ENABLE_LTC_RNG
#define LTC_NO_TEST
#define LTC_NO_ASM
#define LTC_NO_MATH
#define LTC_CLEAN_STACK
/* Bad arguments return CRYPT_INVALID_ARG instead of aborting the process. */
#define ARGTYPE 4

/* Where rng_get_bytes gets the random bytes SQLCipher starts from. Without a
 * system source it times clock() instead, which is weak, and never ends on a
 * computer where a clock() call takes a microsecond or more: 6.5.0 to 6.7.0 on
 * Linux could stay on "Loading..." for ever (GitHub issue 8). Windows always has
 * CryptGenRandom. Elsewhere /dev/urandom needs LTC_DEVRANDOM, and LTC_NO_FILE
 * must stay off. rng_check.c stops the build if that's ever lost. */
#ifdef _WIN32
#define LTC_NO_FILE
#else
#define LTC_DEVRANDOM
#define LTC_TRY_URANDOM_FIRST
#endif

#endif

/*
 * The desk accessory's string functions (da/small.c) against the C library's, on random short strings: the
 * same answer and the same bytes. Built and run by scripts/classic.test.mjs.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void BlockMove(const void *from, void *to, long n)
{
	memmove(to, from, (size_t) n);
}

void *da_memmove(void *to, const void *from, size_t n);
int da_memcmp(const void *a, const void *b, size_t n);
int da_strncmp(const char *a, const char *b, size_t n);
int da_strcmp(const char *a, const char *b);
char *da_strchr(const char *s, int c);
char *da_strrchr(const char *s, int c);
size_t da_strcspn(const char *s, const char *set);
char *da_strpbrk(const char *s, const char *set);
char *da_strncpy(char *to, const char *from, size_t n);
char *da_strncat(char *to, const char *from, size_t n);
char *da_strcat(char *to, const char *from);

#undef memmove
#undef memcmp
#undef strncmp
#undef strcmp
#undef strchr
#undef strrchr
#undef strcspn
#undef strpbrk
#undef strncpy
#undef strncat
#undef strcat
#define memmove da_memmove
#define memcmp da_memcmp
#define strncmp da_strncmp
#define strcmp da_strcmp
#define strchr da_strchr
#define strrchr da_strrchr
#define strcspn da_strcspn
#define strpbrk da_strpbrk
#define strncpy da_strncpy
#define strncat da_strncat
#define strcat da_strcat
#define SMALL_HOST_TEST
#include "../da/small.c"
#undef memmove
#undef memcmp
#undef strncmp
#undef strcmp
#undef strchr
#undef strrchr
#undef strcspn
#undef strpbrk
#undef strncpy
#undef strncat
#undef strcat

static int sign(int n)
{
	return (n > 0) - (n < 0);
}

/* a string of 0 to 11 bytes from a small alphabet, so matches are common; a high byte too */
static void make(char *s)
{
	static const char letters[] = "aab/\351";
	int n = rand() % 12, i;

	memset(s, '#', 40);
	for (i = 0; i < n; i++)
		s[i] = letters[rand() % 5];
	s[n] = '\0';
}

#define SAME(what, ok) do { if (!(ok)) { printf("FAIL %s: \"%s\" \"%s\" %d\n", what, a, b, (int) n); return 1; } } while (0)

int main(void)
{
	static const char wanted[] = "ab/\351z";
	int round;

	srand(1);
	for (round = 0; round < 200000; round++) {
		char a[40], b[40], x[80], y[80];
		size_t n = (size_t) (rand() % 14);
		int c = wanted[rand() % 6];       /* the NUL too */

		make(a);
		make(b);
		SAME("strcmp", sign(da_strcmp(a, b)) == sign(strcmp(a, b)));
		SAME("strncmp", sign(da_strncmp(a, b, n)) == sign(strncmp(a, b, n)));
		SAME("memcmp", sign(da_memcmp(a, b, n)) == sign(memcmp(a, b, n)));
		SAME("strchr", da_strchr(a, c) == strchr(a, c));
		SAME("strrchr", da_strrchr(a, c) == strrchr(a, c));
		SAME("strcspn", da_strcspn(a, b) == strcspn(a, b));
		SAME("strpbrk", da_strpbrk(a, b) == strpbrk(a, b));
		memset(x, '#', sizeof x);
		memset(y, '#', sizeof y);
		SAME("strncpy", da_strncpy(x, a, n) == x && strncpy(y, a, n) == y && !memcmp(x, y, sizeof x));
		strcpy(x, a);
		strcpy(y, a);
		SAME("strncat", da_strncat(x, b, n) == x && strncat(y, b, n) == y && !memcmp(x, y, sizeof x));
		SAME("strcat", da_strcat(x, b) == x && strcat(y, b) == y && !memcmp(x, y, sizeof x));
		SAME("memmove", da_memmove(x + 2, x, n) == x + 2 && memmove(y + 2, y, n) == y + 2 && !memcmp(x, y, sizeof x));
	}
	puts("small.c: as the C library's");
	return 0;
}

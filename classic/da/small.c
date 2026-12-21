/*
 * The desk accessory's own string functions: a DA must stay under 32 KB, and
 * the C library's are written for speed (strchr alone is 292 bytes). Linked
 * into the DA only, where they take the library's place. Built with
 * -fno-builtin, so the compiler doesn't turn a loop back into a call to itself.
 */
#include <stddef.h>
#ifndef SMALL_HOST_TEST                    /* classic/tests/test_small.c */
#include <Memory.h>
#endif

void *memmove(void *to, const void *from, size_t n)
{
	BlockMove(from, to, (long) n);         /* overlapping is fine */
	return to;
}

int memcmp(const void *a, const void *b, size_t n)
{
	const unsigned char *p = a, *q = b;

	for (; n; n--, p++, q++)
		if (*p != *q)
			return *p - *q;
	return 0;
}

int strncmp(const char *a, const char *b, size_t n)
{
	for (; n; n--, a++, b++)
		if (*a != *b || !*a)
			return (unsigned char) *a - (unsigned char) *b;
	return 0;
}

int strcmp(const char *a, const char *b)
{
	return strncmp(a, b, (size_t) -1);
}

char *strchr(const char *s, int c)
{
	for (;; s++) {
		if (*s == (char) c)
			return (char *) s;
		if (!*s)
			return NULL;
	}
}

char *strrchr(const char *s, int c)
{
	char *found = NULL;

	for (; (s = strchr(s, c)) != NULL; s++) {
		found = (char *) s;
		if (!*s)
			break;
	}
	return found;
}

size_t strcspn(const char *s, const char *set)
{
	const char *p = s;

	while (*p && !strchr(set, *p))
		p++;
	return (size_t) (p - s);
}

char *strpbrk(const char *s, const char *set)
{
	s += strcspn(s, set);
	return *s ? (char *) s : NULL;
}

char *strncpy(char *to, const char *from, size_t n)
{
	char *p = to;

	for (; n; n--)
		if ((*p++ = *from) != '\0')
			from++;
	return to;
}

char *strncat(char *to, const char *from, size_t n)
{
	char *p = strchr(to, '\0');

	while (n-- && *from)
		*p++ = *from++;
	*p = '\0';
	return to;
}

char *strcat(char *to, const char *from)
{
	return strncat(to, from, (size_t) -1);
}

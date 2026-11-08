#!/usr/bin/env perl
# mutation-apply.pl count|apply <file>: one line of the mutation list, read
# as data. the gate (bin/test-auto-handoff-mutations.sh) passes the line's
# substitution field in $ENV{E}, and nothing in it is ever run as code.
#
# the field is one or more plain substitutions, s<d>pattern<d>replacement<d>
# with <d> / or # and no modifier or s, joined by ";" and one or more spaces.
# a backslash escapes the character after it, the delimiter included.
#
# a pattern is not empty (perl would reuse the last pattern that matched),
# holds no (?{, (??{ or (*{, the opening of a code group, even in a character
# class or a comment, where perl would read it as text (write \( for a literal
# ( there; perl also refuses a code group in a pattern compiled at run time,
# as here), no $ but before ), | or its end, no unescaped @, and none of \Q,
# \E, \U, \L, \u, \l or \F: perl reads those in a pattern it is given as
# source text before the regex does, as a variable or a change of case, and
# here they would mean something else. as perl does, the backslash before the
# delimiter is dropped before the regex sees the pattern.
#
# a replacement holds literal text; $<n> and ${<n>}, the text of group <n>
# from 1 (empty when it took no part), not followed by [, { or ->; \n and \t;
# and a backslash before any other character that is not a letter, a digit or
# _, which stands for that character. a $ is written \$, an @ \@.
#
# so each field gives what perl's own s/// gives for it. count prints how
# many times each substitution matches the file, one a line; apply makes each
# substitution at its first match, in order, and writes the file. the file is
# a plain file, not a link (a link or anything else exits nonzero and prints
# "not a plain file: <file>"), read whole, as bytes, and written by a new file
# in the same folder, with the old file's mode, renamed over it: a rename
# replaces the name and never follows a link. a field outside the grammar
# exits 3 and prints "not a plain substitution: <why>"; a pattern that does
# not compile exits nonzero with perl's reason.
use strict;
use Fcntl qw(O_RDONLY O_WRONLY O_CREAT O_EXCL O_NOFOLLOW);

sub refuse {
  print "not a plain substitution: $_[0]\n";
  exit 3;
}

my ($mode, $file) = @ARGV;
die "usage: mutation-apply.pl count|apply <file>\n"
  unless @ARGV == 2 && ($mode eq 'count' || $mode eq 'apply');
# an empty or missing field is refused below: it does not start with s.
my $field = $ENV{E} // '';

# part($pos, $d): the text from $pos up to the next $d that no backslash
# escapes, as written, and the position after that $d.
sub part {
  my ($pos, $d) = @_;
  my $text = '';
  while ($pos < length $field) {
    my $c = substr($field, $pos, 1);
    if ($c eq '\\' && $pos + 1 < length $field) {
      $text .= substr($field, $pos, 2);
      $pos += 2;
    } elsif ($c eq $d) {
      return ($text, $pos + 1);
    } else {
      $text .= $c;
      $pos++;
    }
  }
  refuse("its delimiter $d does not close");
}

# pattern($text, $d): the pattern as perl's s/// hands it to the regex, or a
# refusal of what perl would read in it as source text. perl drops the
# backslash before the delimiter and keeps every other pair as written, so a
# \# in a # field is a # to the regex (a comment under (?x)).
sub pattern {
  my ($text, $d) = @_;
  refuse('its pattern is empty: perl would use the last pattern that matched') if $text eq '';
  my $out = '';
  for (my $i = 0; $i < length $text; $i++) {
    my $c = substr($text, $i, 1);
    if ($c eq '\\') {
      my $e = substr($text, ++$i, 1);
      refuse("its pattern holds \\$e, which perl reads as a change of case") if $e =~ /^[QEULulF]$/;
      $out .= $e eq $d ? $d : "\\$e";
    } elsif ($c eq '$') {
      my $next = substr($text, $i + 1, 1);
      refuse('its pattern holds a $ that perl reads as a variable (write \\$ for a $)')
        unless $next eq '' || $next eq ')' || $next eq '|';
      $out .= $c;
    } elsif ($c eq '@') {
      refuse('its pattern holds an @ that is not escaped (write \\@)');
    } elsif ($c eq '(' && substr($text, $i + 1) =~ /^(?:\?\??|\*)\{/) {
      refuse('its pattern holds the opening of a code group: (?{, (??{ or (*{, refused even in a character class or a comment (write \\( for a literal ()');
    } else {
      $out .= $c;
    }
  }
  return $out;
}

# template($text): the replacement as a list of literal texts and group
# numbers (references), or a refusal.
sub template {
  my ($text) = @_;
  my @parts;
  my $literal = '';
  my $i = 0;
  while ($i < length $text) {
    my $c = substr($text, $i, 1);
    if ($c eq '\\') {
      my $e = substr($text, $i + 1, 1);
      if ($e eq 'n') {
        $literal .= "\n";
      } elsif ($e eq 't') {
        $literal .= "\t";
      } elsif ($e =~ /^\w$/) {
        refuse("its replacement holds the escape \\$e");
      } else {
        $literal .= $e;
      }
      $i += 2;
    } elsif ($c eq '$') {
      my $rest = substr($text, $i + 1);
      my ($group, $length);
      if ($rest =~ /^\{([1-9][0-9]*)\}/) {
        ($group, $length) = ($1, length($1) + 2);
      } elsif ($rest =~ /^([1-9][0-9]*)/) {
        ($group, $length) = ($1, length $1);
      } else {
        refuse('its replacement holds a $ that is not a group number from 1 (write \\$ for a $)');
      }
      refuse('its replacement holds a group number followed by [, { or ->')
        if substr($rest, $length) =~ /^(?:\[|\{|->)/;
      push @parts, $literal, \$group;
      $literal = '';
      $i += 1 + $length;
    } elsif ($c eq '@') {
      refuse('its replacement holds an @ that is not escaped (write \\@)');
    } else {
      $literal .= $c;
      $i++;
    }
  }
  push @parts, $literal;
  return \@parts;
}

my @subs;
my $pos = 0;
while (1) {
  refuse('it is not a substitution: it does not start with s') unless substr($field, $pos, 1) eq 's';
  my $d = substr($field, $pos + 1, 1);
  refuse('its delimiter is not / or #') unless $d eq '/' || $d eq '#';
  my ($pat, $rep);
  ($pat, $pos) = part($pos + 2, $d);
  ($rep, $pos) = part($pos, $d);
  my $modifier = '';
  $modifier .= substr($field, $pos++, 1) while substr($field, $pos, 1) =~ /^[A-Za-z]$/;
  refuse("its modifier is $modifier: only s, or none, is plain") unless $modifier eq '' || $modifier eq 's';
  push @subs, [pattern($pat, $d), $modifier, template($rep)];
  last if $pos == length $field;
  refuse('it has text after a substitution') unless substr($field, $pos) =~ /^;( +)s/;
  $pos += 1 + length $1;
}

# lstat does not follow a link, and O_NOFOLLOW refuses one put in its place
# between the two.
my @st = lstat $file or die "cannot read $file: $!\n";
die "not a plain file: $file\n" if -l _ || !-f _;
sysopen my $in, $file, O_RDONLY | O_NOFOLLOW or die "cannot read $file: $!\n";
binmode $in;
my $text = do { local $/; <$in> };
close $in;

my @compiled = map { $_->[1] eq 's' ? qr/$_->[0]/s : qr/$_->[0]/ } @subs;

if ($mode eq 'count') {
  # a loop, not a list: in a list, //g gives each match's groups.
  for my $re (@compiled) {
    my $count = 0;
    $count++ while $text =~ /$re/g;
    print "$count\n";
  }
  exit 0;
}

for my $k (0 .. $#subs) {
  next unless $text =~ $compiled[$k];
  my ($from, $to) = ($-[0], $+[0]);
  my @groups = map { defined $-[$_] ? substr($text, $-[$_], $+[$_] - $-[$_]) : '' } 0 .. $#+;
  my $out = join '', map { ref $_ ? ($groups[$$_] // '') : $_ } @{ $subs[$k][2] };
  substr($text, $from, $to - $from) = $out;
}
# a new file, then a rename over the old name: neither follows a link. the
# mode is set by chmod, since sysopen's is masked by the umask.
my $tmp = "$file.mutation-$$";
sysopen my $outfh, $tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600 or die "cannot write $file: $!\n";
binmode $outfh;
my $ok = (print {$outfh} $text);
$ok = close($outfh) && $ok;
$ok = $ok && chmod($st[2] & 07777, $tmp) && rename($tmp, $file);
unless ($ok) {
  my $why = "$!";
  unlink $tmp;
  die "cannot write $file: $why\n";
}

#include <stdio.h>
#include <stdlib.h>
#include <conio.h>
#include <string.h>

FILE *inter,*input,*optab,*symtab;
char code[20],value[20];
char opcode[20],operand[20],label[20];
int locctr,start,len;


int readIns

int main(){
    FILE *lengthFile;

    input = fopen("input.txt","r");
    optab = fopen("optab.txt","r");
    symtab = fopen("symtab.txt","w");
    inter = fopen("inter.txt","w");

    if (input == NULL || optab == NULL){
        printf("FIle not exists\n");
        return 1;
    }

    if (!readInstruction()){
        printf("File is empty\n");
        return 1;
    }

    if (strcmp(operand,"START") == 0){
        locctr = (int)strtol(opcode,NULL,16);
        start = locctr;

        fprintf(inter,"%04X\t%s\t%s\t%s",locctr,label,operand,opcode);

        if (!readInstruction()){
            return 1;
        }
    }
    else{
        locctr = 0;
        start = 0;
    }

    while(strcmp(opcode,"END") != 0){
        fprintf(inter,"%04X\t%s\t%s\t%s",locctr,label,operand,opcode);

        writeSymtab(label,locctr);

        if (searchOptab(opcode)) locctr += 3;
        else if (strcmp(opcode,"WORD") == 0) locctr += 3;
        else if (strcmp(opcode,"RESW") == 0) locctr += 3*atoi(operand);
        else if (strcmp(opcode,"RESB") == 0){
            if (operand[0] == 'C'){
                locctr += strlen(operand) -3;
            }
            else if (operand[0] == 'X'){
                locctr += (strlen(operand) - 3)/2;
            }
        } 

        if (!readInstruction()) break;
    }

    fprintf(inter,"%04X\t%s\t%s\t%s",locctr,label,operand,opcode);
    len = locctr - start;

    lengthFile = fopen("length.txt","w");
    if (lengthFile == NULL){
        fprintf(lengthFile,"Starting Address: %04X\n",start);
        fprintf(lengthFile,"Program Length: %04X\n",length);
        fclose(lengthFile);
    }

    printf("Pass 1 completed successfully!");
    printf("Program Length:%04X",length);

    fclose(input);
    fclose(optab);
    fclose(symtab);
    fclose(inter);

    return 0;
}